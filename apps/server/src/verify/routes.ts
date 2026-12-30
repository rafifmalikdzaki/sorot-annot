import { memberNames } from "../members.js";
import type { Context, Hono } from "hono";
import {
  PII_LABEL_RE,
  needsPiiComment,
  type LabelSetVersion,
  createId,
  findPiiProblem,
  fromPiiPayload,
  buildMaskedText,
  comparePii,
  entitiesKey,
  piiAnswerKey,
  piiOutcome,
  sortEntities,
  toPiiPayload,
  type Actor,
  type AnnotationRevision,
  type Decision,
  type Item,
  type PiiAnswer,
  type PiiEntity,
  type PolicyAction,
  type Project
} from "@sorot/core";
import { appendActivityTx } from "../audit.js";
import type { UserRecord } from "../auth/service.js";
import type { AsyncTxQuery, DbPort } from "../db/port.js";
import { stateCte, type VerifyState } from "./state.js";

function pageStart(after: string | undefined): number {
  const n = Number(after ?? -1);
  return Number.isSafeInteger(n) ? n : -1;
}

/** Rows a reviewer gets at a time; the next batch comes only when they ask for it. */
const BATCH_SIZE = 20;
const PAGE = 50;
const DECISION_PAGE = 10;
const EXPORT_PAGE = 500;
/** Below this many double-checked rows an agreement score is too noisy to report. */
const MIN_PAIRS = 20;

type Row = { data_json: string };
type Guard =
  | { ok: true; actor: Actor | null; user: UserRecord | null }
  | { ok: false; response: Response };

interface Deps {
  db: DbPort;
  hmacKey: string;
  guard: (c: Context, action: PolicyAction, projectId: string) => Promise<Guard>;
}

class ApiError extends Error {
  readonly status: 400 | 403 | 404 | 409;
  constructor(status: 400 | 403 | 404 | 409, code: string) {
    super(code);
    this.status = status;
  }
}

const parse = <T>(row: Row): T => JSON.parse(row.data_json) as T;

const MAX_LABELS = 200;
const MAX_MIN_REVIEWERS = 5;
const CUSTOM_LABEL_COLOR = "#DCC8FF";

export function originalEntities(item: Item): PiiEntity[] {
  return (item.content.entities as PiiEntity[] | undefined) ?? [];
}

function readAnswer(body: Partial<PiiAnswer>, item: Item, complete: boolean): PiiAnswer {
  const answered = typeof body.maskOk === "boolean" && typeof body.sentenceOk === "boolean";
  if (!Array.isArray(body.entities) || (complete && !answered)) throw new ApiError(400, "incomplete_answer");
  const entities = body.entities.map(({ start, end, label, text, action }) => ({ start, end, label, text, action }));
  const problem = findPiiProblem(String(item.content.text ?? ""), entities);
  if (problem) throw new ApiError(400, problem);
  const text = String(item.content.text ?? "");
  const fix = String(body.sentenceFix ?? "").slice(0, 20_000);
  return {
    entities: sortEntities(entities),
    maskOk: typeof body.maskOk === "boolean" ? body.maskOk : null,
    sentenceOk: typeof body.sentenceOk === "boolean" ? body.sentenceOk : null,
    sentenceFix: body.sentenceOk === false && fix.trim() && fix !== text ? fix : "",
    comment: String(body.comment ?? "").trim().slice(0, 4000)
  };
}

/** Strictly after everything already recorded, so ordering never depends on client clocks. */
function* nextTimestamp(q: AsyncTxQuery, itemId: string): Generator<Promise<unknown>, string, unknown> {
  const last = (yield q.get<{ at: string | null }>(
    `SELECT MAX(at) AS at FROM (
      SELECT MAX(created_at) AS at FROM annotation_revisions WHERE item_id = ?
      UNION ALL SELECT MAX(created_at) AS at FROM decisions WHERE item_id = ?) x`,
    [itemId, itemId]
  )) as { at: string | null } | undefined;
  return new Date(Math.max(Date.now(), last?.at ? Date.parse(last.at) + 1 : 0)).toISOString();
}

function* itemState(q: AsyncTxQuery, projectId: string, minReviewers: number, itemId: string): Generator<Promise<unknown>, VerifyState, unknown> {
  const cte = stateCte(projectId, minReviewers, itemId);
  const row = (yield q.get<{ state: VerifyState }>(`WITH ${cte.sql} SELECT state FROM state`, cte.params)) as
    | { state: VerifyState }
    | undefined;
  if (!row) throw new ApiError(404, "not_found");
  return row.state;
}

export function registerVerifyRoutes(app: Hono, { db, hmacKey, guard }: Deps): void {
  async function enter(c: Context, action: PolicyAction) {
    const projectId = c.req.param("pid") ?? "";
    const g = await guard(c, action, projectId);
    if (!g.ok) return g;
    if (!g.actor || !g.user) throw new ApiError(403, "sign_in_required");
    const row = await db.get<Row>("SELECT data_json FROM projects WHERE id = ?", [projectId]);
    const project = row ? parse<Project>(row) : null;
    if (project?.workflow !== "pii_verify") throw new ApiError(404, "not_found");
    return { ok: true as const, projectId, project, minReviewers: project.annotatorsPerItem, actor: g.actor, user: g.user };
  }

  type Entered = Extract<Awaited<ReturnType<typeof enter>>, { ok: true }>;

  function route(method: "get" | "post", path: string, action: PolicyAction, run: (c: Context, ctx: Entered) => Promise<Response>) {
    app[method](`/api/verify/:pid${path}`, async (c: Context) => {
      try {
        const ctx = await enter(c, action);
        return ctx.ok ? await run(c, ctx) : ctx.response;
      } catch (err) {
        if (err instanceof ApiError) return c.json({ error: err.message }, err.status);
        throw err;
      }
    });
  }

  function* audit(q: AsyncTxQuery, ctx: Entered, action: string, itemId: string | null) {
    yield* appendActivityTx(
      q,
      {
        actorId: ctx.user.id,
        actorLabel: ctx.user.username ?? ctx.user.id,
        actorRole: ctx.user.role,
        category: "annotation",
        action,
        projectId: ctx.projectId,
        targetType: itemId ? "item" : "project",
        targetId: itemId ?? ctx.projectId,
        result: "ok"
      },
      hmacKey
    );
  }

  const canManage = (ctx: Entered) => ctx.actor.role === "admin" || ctx.actor.role === "organizer";

  route("get", "/summary", "annotation.read_own", async (c, ctx) => {
    const cte = stateCte(ctx.projectId, ctx.minReviewers);
    const states = await db.all<{ state: VerifyState; split: string | null; n: number }>(
      `WITH ${cte.sql} SELECT s.state, i.batch_name AS split, COUNT(*) AS n FROM state s
       JOIN (SELECT id, CASE WHEN data_json LIKE '%"batch":"test"%' THEN 'test' ELSE 'train' END AS batch_name FROM items WHERE project_id = ?) i
         ON i.id = s.item_id GROUP BY s.state, i.batch_name`,
      [...cte.params, ctx.projectId]
    );
    const people = await db.all<{ id: string; name: string; n: number }>(
      `SELECT r.actor_id AS id, COALESCE(u.username, r.actor_id) AS name, COUNT(DISTINCT r.item_id) AS n
       FROM annotation_revisions r LEFT JOIN users u ON u.id = r.actor_id
       WHERE r.project_id = ? AND r.submitted = 1 GROUP BY r.actor_id, u.username ORDER BY n DESC`,
      [ctx.projectId]
    );
    const names = await memberNames(db);
    const counts = { open: 0, decision: 0, verified: 0 };
    const test = { total: 0, verified: 0 };
    for (const s of states) {
      counts[s.state] += Number(s.n);
      if (s.split === "test") {
        test.total += Number(s.n);
        if (s.state === "verified") test.verified += Number(s.n);
      }
    }
    return c.json({
      minReviewers: ctx.minReviewers,
      total: counts.open + counts.decision + counts.verified,
      ...counts,
      test,
      mine: Number(people.find((p) => p.id === ctx.actor.id)?.n ?? 0),
      people: canManage(ctx) ? people.map((p) => ({ id: p.id, name: names.get(p.id) ?? p.name, n: Number(p.n) })) : []
    });
  });

  // Any checker may add a label the dataset does not have; it becomes a new label set version for everyone.
  route("post", "/labels", "annotation.submit", async (c, ctx) => {
    const body = (await c.req.json().catch(() => ({}))) as { name?: unknown };
    const name = String(body.name ?? "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^[_0-9]+|_+$/g, "");
    if (!PII_LABEL_RE.test(name) || name.length > 40) throw new ApiError(400, "bad_label");
    const labelSet = await db.tx(function* (q) {
      const row = (yield q.get<Row>(
        "SELECT data_json FROM label_set_versions WHERE project_id = ? ORDER BY version DESC LIMIT 1",
        [ctx.projectId]
      )) as Row;
      const current = parse<LabelSetVersion>(row);
      if (current.labels.some((l) => l.name === name)) return current;
      if (current.labels.length >= MAX_LABELS) throw new ApiError(400, "too_many_labels");
      const next: LabelSetVersion = {
        ...current,
        id: createId(),
        version: current.version + 1,
        labels: [
          ...current.labels,
          { id: name, name, meaning: "", color: CUSTOM_LABEL_COLOR, key: null, order: current.labels.length, archived: false }
        ],
        createdAt: new Date().toISOString()
      };
      yield q.run("INSERT INTO label_set_versions (id, project_id, version, data_json) VALUES (?, ?, ?, ?)", [
        next.id, ctx.projectId, next.version, JSON.stringify(next)
      ]);
      const project = parse<Project>(
        (yield q.get<Row>("SELECT data_json FROM projects WHERE id = ?", [ctx.projectId])) as Row
      );
      yield q.run("UPDATE projects SET data_json = ? WHERE id = ?", [
        JSON.stringify({ ...project, activeLabelSetVersion: next.version }), ctx.projectId
      ]);
      yield* audit(q, ctx, "label.added", null);
      return next;
    });
    return c.json({ labelSet, name });
  });

  // Hands out rows on demand, so fast and late-joining reviewers never wait on a fixed split.
  route("post", "/next", "annotation.submit", async (c, ctx) => {
    const me = ctx.actor.id;
    const { claim } = (await c.req.json()) as { claim?: boolean };
    const rows = await db.tx(function* (q) {
      const mine = () =>
        q.all<Row & { id: string }>(
          `SELECT i.id, i.data_json FROM assignments a JOIN items i ON i.id = a.item_id
           WHERE a.project_id = ? AND a.annotator_id = ?
             AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.item_id = i.id AND d.action = 'approve')
             AND NOT EXISTS (
               SELECT 1 FROM annotation_revisions r WHERE r.item_id = i.id AND r.actor_id = ? AND r.submitted = 1
                 AND r.created_at > COALESCE((SELECT MAX(d.created_at) FROM decisions d
                   WHERE d.item_id = i.id AND d.action = 'request_revision'), ''))
           ORDER BY i.position LIMIT ${2 * BATCH_SIZE}`,
          [ctx.projectId, me, me]
        );
      const held = (yield mine()) as Array<Row & { id: string }>;
      if (held.length > 0 || !claim) return held;
      const free = (yield q.all<{ id: string }>(
        `SELECT i.id FROM items i WHERE i.project_id = ?
           AND (SELECT COUNT(*) FROM assignments a WHERE a.item_id = i.id) < CASE WHEN i.slots > ? THEN i.slots ELSE ? END
           AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.annotator_id = ?)
           AND NOT EXISTS (SELECT 1 FROM annotation_revisions r WHERE r.item_id = i.id AND r.actor_id = ? AND r.submitted = 1)
           AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.item_id = i.id AND (d.action = 'approve' OR d.reviewer_id = ?))
         ORDER BY i.position LIMIT ${BATCH_SIZE}`,
        [ctx.projectId, ctx.minReviewers, ctx.minReviewers, me, me, me]
      )) as Array<{ id: string }>;
      const createdAt = new Date().toISOString();
      if (free.length > 0) {
        const batch = free.map(({ id: itemId }) => ({ id: createId(), projectId: ctx.projectId, itemId, annotatorId: me, createdAt }));
        yield q.run(
          `INSERT INTO assignments (id, project_id, item_id, annotator_id, data_json) VALUES ${batch.map(() => "(?, ?, ?, ?, ?)").join(", ")}`,
          batch.flatMap((a) => [a.id, a.projectId, a.itemId, a.annotatorId, JSON.stringify(a)])
        );
      }
      return free.length > 0 ? ((yield mine()) as Array<Row & { id: string }>) : held;
    });
    // A batch shares one timestamp, so its size is known even after a reload.
    const latest = (
      await db.all<Row>("SELECT data_json FROM assignments WHERE project_id = ? AND annotator_id = ? ORDER BY id DESC LIMIT ?", [
        ctx.projectId,
        me,
        BATCH_SIZE
      ])
    ).map((r) => parse<{ createdAt: string }>(r).createdAt);
    return c.json({
      tasks: await tasksFor(rows, me),
      batch: latest.filter((at) => at === latest[0]).length
    });
  });

  /** The rows with my latest answer and any reason they were sent back, in two queries however many rows there are. */
  async function tasksFor(rows: Row[], actorId: string) {
    const items = rows.map((r) => parse<Item>(r));
    if (items.length === 0) return [];
    const ids = items.map((i) => i.id);
    const marks = ids.map(() => "?").join(", ");
    type ItemRow = Row & { item_id: string };
    // Oldest first, so the newest row for each item is the one that stays in the map.
    const mine = await db.all<ItemRow>(
      `SELECT item_id, data_json FROM annotation_revisions WHERE item_id IN (${marks}) AND actor_id = ? ORDER BY created_at, id`,
      [...ids, actorId]
    );
    const decided = await db.all<ItemRow>(
      `SELECT item_id, data_json FROM decisions WHERE item_id IN (${marks}) ORDER BY created_at, id`,
      ids
    );
    const lastAnswer = new Map(mine.map((r) => [r.item_id, r]));
    const lastDecision = new Map(decided.map((r) => [r.item_id, r]));
    return items.map((item) => {
      const last = lastAnswer.get(item.id);
      const back = lastDecision.get(item.id);
      const revision = last ? parse<AnnotationRevision>(last) : null;
      const decision = back ? parse<Decision>(back) : null;
      return {
        item,
        parentId: revision?.id ?? null,
        saved: revision ? { answer: fromPiiPayload(revision.payload), submitted: revision.submittedAt !== null } : null,
        returnedReason: decision?.action === "request_revision" ? decision.reason : null
      };
    });
  }

  // Every row I was given, oldest batch first, so I can move back and forth and correct a slip until someone approves it.
  route("get", "/rows", "annotation.submit", async (c, ctx) => {
    const rows = await db.all<Row & { id: string; position: number; done: number }>(
      `SELECT i.id, i.position, a.data_json, CASE WHEN EXISTS (
         SELECT 1 FROM annotation_revisions r WHERE r.item_id = i.id AND r.actor_id = ? AND r.submitted = 1
           AND r.created_at > COALESCE((SELECT MAX(d.created_at) FROM decisions d
             WHERE d.item_id = i.id AND d.action = 'request_revision'), '')) THEN 1 ELSE 0 END AS done
       FROM assignments a JOIN items i ON i.id = a.item_id
       WHERE a.project_id = ? AND a.annotator_id = ?
         AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.item_id = i.id AND d.action = 'approve')`,
      [ctx.actor.id, ctx.projectId, ctx.actor.id]
    );
    // A batch shares one timestamp.
    const given = rows
      .map((r) => ({ id: r.id, done: Number(r.done) === 1, position: Number(r.position), at: parse<{ createdAt: string }>(r).createdAt }))
      .sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.position - y.position));
    const newest = given.at(-1)?.at;
    return c.json({ rows: given.map(({ id, done, at }) => ({ id, done, latest: at === newest })) });
  });

  route("get", "/tasks", "annotation.submit", async (c, ctx) => {
    const ids = (c.req.query("ids") ?? "").split(",").filter(Boolean).slice(0, 2 * BATCH_SIZE);
    if (ids.length === 0) return c.json({ tasks: [] });
    const rows = await db.all<Row>(
      `SELECT i.data_json FROM items i JOIN assignments a ON a.item_id = i.id AND a.annotator_id = ?
       WHERE i.project_id = ? AND i.id IN (${ids.map(() => "?").join(", ")})
         AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.item_id = i.id AND d.action = 'approve')`,
      [ctx.actor.id, ctx.projectId, ...ids]
    );
    return c.json({ tasks: await tasksFor(rows, ctx.actor.id) });
  });

  route("post", "/items/:iid/revisions", "annotation.submit", async (c, ctx) => {
    const itemId = c.req.param("iid") ?? "";
    const body = (await c.req.json()) as Partial<PiiAnswer> & {
      id?: string;
      parentId?: string | null;
      kind?: string;
      seconds?: number;
    };
    if (!body.id || (body.kind !== "draft" && body.kind !== "submit")) throw new ApiError(400, "invalid_request");
    const { id, kind } = body;
    const seconds = Number.isFinite(body.seconds) ? Math.min(3600, Math.max(0, body.seconds!)) : 0;

    const saved = await db.tx(function* (q) {
      const itemRow = (yield q.get<Row>(
        `SELECT i.data_json FROM items i JOIN assignments a ON a.item_id = i.id AND a.annotator_id = ?
         WHERE i.id = ? AND i.project_id = ?`,
        [ctx.actor.id, itemId, ctx.projectId]
      )) as Row | undefined;
      if (!itemRow) throw new ApiError(404, "not_assigned");
      const item = parse<Item>(itemRow);
      const answer = readAnswer(body, item, kind === "submit");
      const outcome = piiOutcome(originalEntities(item), answer);
      if (kind === "submit") {
        // Editing the masks means the original ones were not right.
        if (outcome === "changed" && answer.maskOk) throw new ApiError(400, "changed_masks_marked_correct");
        if (needsPiiComment(originalEntities(item), answer)) throw new ApiError(400, "comment_required");
      }

      const last = (yield q.get<Row & { id: string; submitted: number }>(
        "SELECT id, submitted, data_json FROM annotation_revisions WHERE item_id = ? AND actor_id = ? ORDER BY created_at DESC, id DESC LIMIT 1",
        [itemId, ctx.actor.id]
      )) as (Row & { id: string }) | undefined;
      if (last?.id === id) return parse<AnnotationRevision>(last); // Retried request.
      if ((last?.id ?? null) !== (body.parentId ?? null)) throw new ApiError(409, "changed_elsewhere");

      const decided = (yield q.get<{ action: string }>(
        "SELECT action FROM decisions WHERE item_id = ? ORDER BY created_at DESC, id DESC LIMIT 1",
        [itemId]
      )) as { action: string } | undefined;
      if (decided?.action === "approve") throw new ApiError(409, "already_decided");

      const now = yield* nextTimestamp(q, itemId);
      const rev: AnnotationRevision = {
        id,
        projectId: ctx.projectId,
        itemId,
        actorId: ctx.actor.id,
        parentId: last?.id ?? null,
        kind,
        labelSetVersion: ctx.project.activeLabelSetVersion,
        guidelineVersion: ctx.project.activeGuidelineVersion,
        seconds,
        payload: toPiiPayload(answer),
        flags: [],
        submittedAt: kind === "submit" ? now : null,
        createdAt: now
      };
      yield q.run(
        `INSERT INTO annotation_revisions
           (id, project_id, item_id, actor_id, parent_id, created_at, submitted, outcome, answer_key, data_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, rev.projectId, itemId, rev.actorId, rev.parentId, now, kind === "submit" ? 1 : 0, outcome, piiAnswerKey(answer), JSON.stringify(rev)]
      );
      if (kind === "submit") yield* audit(q, ctx, "revision.submitted", itemId);
      return rev;
    });
    return c.json({ ok: true, id: saved.id, createdAt: saved.createdAt });
  });

  // Rows needing a second pair of eyes. Never includes rows this person answered.
  route("get", "/decisions", "decision.create", async (c, ctx) => {
    const after = pageStart(c.req.query("after"));
    const cte = stateCte(ctx.projectId, ctx.minReviewers);
    const rows = await db.all<Row & { id: string; position: number }>(
      `WITH ${cte.sql} SELECT i.id, i.position, i.data_json FROM state s JOIN items i ON i.id = s.item_id
       WHERE s.state = 'decision' AND s.position > ?
         AND NOT EXISTS (SELECT 1 FROM annotation_revisions r WHERE r.item_id = i.id AND r.actor_id = ?)
       ORDER BY s.position LIMIT ${DECISION_PAGE}`,
      [...cte.params, after, ctx.actor.id]
    );
    const tasks = [];
    for (const row of rows) {
      const one = stateCte(ctx.projectId, ctx.minReviewers, row.id);
      const answers = await db.all<Row>(
        `WITH ${one.sql} SELECT r.data_json FROM fresh f JOIN annotation_revisions r ON r.id = f.id ORDER BY r.created_at`,
        one.params
      );
      tasks.push({
        item: parse<Item>(row),
        answers: answers.map((a, i) => {
          const rev = parse<AnnotationRevision>(a);
          return { id: rev.id, name: `R${i + 1}`, answer: fromPiiPayload(rev.payload) };
        })
      });
    }
    return c.json({ tasks, next: rows.length === DECISION_PAGE ? Number(rows.at(-1)!.position) : null });
  });

  route("post", "/items/:iid/decision", "decision.create", async (c, ctx) => {
    const itemId = c.req.param("iid") ?? "";
    const body = (await c.req.json()) as Partial<PiiAnswer> & {
      id?: string;
      action?: string;
      reason?: string;
      /** The answers this decision was based on; refuses if one changed meanwhile. */
      basedOn?: string[];
    };
    if (!body.id || (body.action !== "approve" && body.action !== "request_revision")) {
      throw new ApiError(400, "invalid_request");
    }
    const { id, action } = body;
    const reason = String(body.reason ?? "").trim().slice(0, 4000);
    if (action === "request_revision" && !reason) throw new ApiError(400, "comment_required");
    await db.tx(function* (q) {
      if ((yield q.get("SELECT id FROM decisions WHERE id = ? AND item_id = ? AND reviewer_id = ?", [id, itemId, ctx.actor.id])) as unknown) {
        return;
      }
      const row = (yield q.get<Row>("SELECT data_json FROM items WHERE id = ? AND project_id = ?", [itemId, ctx.projectId])) as Row | undefined;
      if (!row) throw new ApiError(404, "not_found");
      const own = (yield q.get("SELECT id FROM annotation_revisions WHERE item_id = ? AND actor_id = ? LIMIT 1", [itemId, ctx.actor.id])) as unknown;
      if (own) throw new ApiError(403, "self_review");
      if ((yield* itemState(q, ctx.projectId, ctx.minReviewers, itemId)) !== "decision") throw new ApiError(409, "already_decided");
      const cte = stateCte(ctx.projectId, ctx.minReviewers, itemId);
      const current = (yield q.all<{ id: string }>(`WITH ${cte.sql} SELECT id FROM fresh`, cte.params)) as Array<{ id: string }>;
      const seen = new Set(body.basedOn ?? []);
      if (seen.size !== current.length || current.some((r) => !seen.has(r.id))) throw new ApiError(409, "changed_elsewhere");

      const payload = action === "approve" ? toPiiPayload(readAnswer(body, parse<Item>(row), true)) : undefined;
      const decision: Decision = {
        id,
        projectId: ctx.projectId,
        itemId,
        reviewerId: ctx.actor.id,
        segment: null,
        labelId: null,
        action,
        reason,
        ...(payload ? { payload } : {}),
        createdAt: yield* nextTimestamp(q, itemId)
      };
      yield q.run(
        "INSERT INTO decisions (id, project_id, item_id, reviewer_id, created_at, action, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [id, ctx.projectId, itemId, ctx.actor.id, decision.createdAt, action, JSON.stringify(decision)]
      );
      yield* audit(q, ctx, `decision.${action}`, itemId);
    });
    return c.json({ ok: true });
  });

  route("get", "/items", "project.manage", async (c, ctx) => {
    const after = pageStart(c.req.query("after"));
    const state = c.req.query("state") ?? "";
    const search = (c.req.query("q") ?? "").trim().toLowerCase();
    const cte = stateCte(ctx.projectId, ctx.minReviewers);
    const rows = await db.all<Row & { state: VerifyState; position: number }>(
      `WITH ${cte.sql} SELECT i.data_json, i.position, s.state FROM state s JOIN items i ON i.id = s.item_id
       WHERE s.position > ? AND (? = '' OR s.state = ?) AND (? = '' OR LOWER(i.data_json) LIKE ? ESCAPE '!')
       ORDER BY s.position LIMIT ${PAGE}`,
      [...cte.params, after, state, state, search, `%${search.replace(/[!%_]/g, "!$&")}%`]
    );
    return c.json({
      items: rows.map((r) => {
        const item = parse<Item>(r);
        return { id: item.id, externalId: item.externalId, split: item.batch, text: item.content.text, state: r.state };
      }),
      next: rows.length === PAGE ? Number(rows.at(-1)!.position) : null
    });
  });

  // Gives back rows a person holds but has not answered. Their drafts stay in history.
  route("post", "/release", "item.assign", async (c, ctx) => {
    const { userId } = (await c.req.json()) as { userId?: string };
    if (!userId) throw new ApiError(400, "invalid_request");
    const released = await db.tx(function* (q) {
      const res = (yield q.run(
        `DELETE FROM assignments WHERE project_id = ? AND annotator_id = ? AND NOT EXISTS (
           SELECT 1 FROM annotation_revisions r WHERE r.item_id = assignments.item_id
             AND r.actor_id = assignments.annotator_id AND r.submitted = 1
             AND r.created_at > COALESCE((SELECT MAX(d.created_at) FROM decisions d
               WHERE d.item_id = assignments.item_id AND d.action = 'request_revision'), ''))`,
        [ctx.projectId, userId]
      )) as { changes: number };
      yield* audit(q, ctx, "assignments.released", null);
      return res.changes;
    });
    return c.json({ released });
  });

  /** Each person's FIRST submission: later ones may have been influenced by a decision. Only rows meant for several people. */
  async function firstAnswers(ctx: Entered) {
    const rows = await db.all<Row & { item_id: string; slots: number }>(
      `SELECT r.item_id, i.slots, r.data_json FROM annotation_revisions r JOIN items i ON i.id = r.item_id
       WHERE r.project_id = ? AND r.submitted = 1 AND (i.slots > 1 OR ? > 1) AND NOT EXISTS (
         SELECT 1 FROM annotation_revisions n WHERE n.item_id = r.item_id AND n.actor_id = r.actor_id
           AND n.submitted = 1 AND (n.created_at, n.id) < (r.created_at, r.id))
       ORDER BY r.item_id, r.created_at, r.id`,
      [ctx.projectId, ctx.minReviewers]
    );
    const byItem = new Map<string, { need: number; answers: Array<{ actorId: string; at: string; guideline: number; answer: PiiAnswer }> }>();
    for (const r of rows) {
      const rev = parse<AnnotationRevision>(r);
      const entry = byItem.get(r.item_id) ?? { need: Math.max(Number(r.slots), ctx.minReviewers), answers: [] };
      entry.answers.push({ actorId: rev.actorId, at: rev.createdAt, guideline: rev.guidelineVersion, answer: fromPiiPayload(rev.payload) });
      byItem.set(r.item_id, entry);
    }
    return byItem;
  }

  /** Where reviewers of the same row differed, oldest first. Managers only, and only rows nobody is still answering. */
  route("get", "/map", "project.manage", async (c, ctx) => {
    const complete = [...(await firstAnswers(ctx))]
      .filter(([, row]) => row.answers.length >= Math.max(2, row.need))
      .map(([id, row]) => ({ id, answers: row.answers, at: row.answers.at(-1)!.at }))
      .sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : 0));
    const people = [...new Set(complete.flatMap((r) => r.answers.map((a) => a.actorId)))].sort();
    const names = await memberNames(db);
    const rows = complete.map((r) => ({
      id: r.id,
      guideline: Math.max(...r.answers.map((a) => a.guideline)),
      pairs: r.answers.flatMap((x, i) =>
        r.answers.slice(i + 1).map((y) => {
          const [a, b] = people.indexOf(x.actorId) < people.indexOf(y.actorId) ? [x, y] : [y, x];
          return { a: people.indexOf(a.actorId), b: people.indexOf(b.actorId), ...comparePii(a.answer, b.answer) };
        })
      )
    }));
    return c.json({ people: people.map((id, i) => names.get(id) ?? `R${i + 1}`), rows });
  });

  route("get", "/map/:iid", "project.manage", async (c, ctx) => {
    const row = await db.get<Row>("SELECT data_json FROM items WHERE id = ? AND project_id = ?", [c.req.param("iid") ?? "", ctx.projectId]);
    if (!row) throw new ApiError(404, "not_found");
    const item = parse<Item>(row);
    return c.json({ externalId: item.externalId, text: String(item.content.text ?? "") });
  });

  route("post", "/settings", "project.manage", async (c, ctx) => {
    const { minReviewers } = (await c.req.json()) as { minReviewers?: number };
    if (!Number.isInteger(minReviewers) || minReviewers! < 1 || minReviewers! > MAX_MIN_REVIEWERS) {
      throw new ApiError(400, "invalid_request");
    }
    const project = await db.tx(function* (q) {
      const row = (yield q.get<Row>("SELECT data_json FROM projects WHERE id = ?", [ctx.projectId])) as Row;
      const updated: Project = { ...parse<Project>(row), annotatorsPerItem: minReviewers! };
      yield q.run("UPDATE projects SET data_json = ? WHERE id = ?", [JSON.stringify(updated), ctx.projectId]);
      yield* audit(q, ctx, "project.min_reviewers_changed", null);
      return updated;
    });
    return c.json({ project });
  });

  route("get", "/agreement", "report.read_summary", async (c, ctx) => {
    const pairs = [...(await firstAnswers(ctx)).values()].map((r) => r.answers.map((a) => a.answer)).filter((l) => l.length >= 2);
    let exact = 0;
    let shared = 0;
    let spans = 0;
    const mask = { yes: 0, no: 0, split: 0 };
    const sentence = { yes: 0, no: 0, split: 0 };
    for (const [a, b] of pairs as Array<[PiiAnswer, PiiAnswer]>) {
      if (entitiesKey(a.entities) === entitiesKey(b.entities)) exact += 1;
      const inA = new Set(a.entities.map((e) => entitiesKey([e])));
      shared += b.entities.filter((e) => inA.has(entitiesKey([e]))).length;
      spans += a.entities.length + b.entities.length;
      mask[a.maskOk === b.maskOk ? (a.maskOk ? "yes" : "no") : "split"] += 1;
      sentence[a.sentenceOk === b.sentenceOk ? (a.sentenceOk ? "yes" : "no") : "split"] += 1;
    }
    return c.json({
      pairs: pairs.length,
      enough: pairs.length >= MIN_PAIRS,
      minPairs: MIN_PAIRS,
      exactSpans: pairs.length ? exact / pairs.length : null,
      spanF1: spans ? (2 * shared) / spans : null,
      mask,
      sentence
    });
  });

  route("get", "/export", "project.export", async (c, ctx) => {
    await db.tx(function* (q) {
      yield* audit(q, ctx, "project.exported", null);
    });
    const ids = await db.all<{ actor_id: string }>(
      "SELECT DISTINCT actor_id FROM annotation_revisions WHERE project_id = ? ORDER BY actor_id",
      [ctx.projectId]
    );
    const alias = new Map(ids.map((r, i) => [r.actor_id, `R${i + 1}`]));
    const encoder = new TextEncoder();
    let after = -1;
    const stream = new ReadableStream<Uint8Array>({
      async pull(controller) {
        const rows = await db.all<Row & { id: string; position: number }>(
          `SELECT id, position, data_json FROM items WHERE project_id = ? AND position > ? ORDER BY position LIMIT ${EXPORT_PAGE}`,
          [ctx.projectId, after]
        );
        if (rows.length === 0) {
          controller.close();
          return;
        }
        const from = after;
        after = Number(rows.at(-1)!.position);
        const range = [ctx.projectId, from, after];
        const inRange = "JOIN items i ON i.id = x.item_id WHERE i.project_id = ? AND i.position > ? AND i.position <= ?";
        const [states, revs, decs] = await Promise.all([
          (() => {
            const cte = stateCte(ctx.projectId, ctx.minReviewers);
            return db.all<{ item_id: string; state: VerifyState }>(
              `WITH ${cte.sql} SELECT item_id, state FROM state WHERE position > ? AND position <= ?`,
              [...cte.params, from, after]
            );
          })(),
          db.all<Row>(`SELECT x.data_json FROM annotation_revisions x ${inRange} AND x.submitted = 1 ORDER BY x.created_at, x.id`, range),
          db.all<Row>(`SELECT x.data_json FROM decisions x ${inRange} ORDER BY x.created_at, x.id`, range)
        ]);
        const stateOf = new Map(states.map((s) => [s.item_id, s.state]));
        const latest = new Map<string, Map<string, AnnotationRevision>>();
        for (const r of revs) {
          const rev = parse<AnnotationRevision>(r);
          const people = latest.get(rev.itemId) ?? new Map<string, AnnotationRevision>();
          people.set(rev.actorId, rev);
          latest.set(rev.itemId, people);
        }
        const decisionOf = new Map(decs.map((d) => [parse<Decision>(d).itemId, parse<Decision>(d)]));
        const lines = rows.map((r) =>
          exportLine(parse<Item>(r), stateOf.get(r.id) ?? "open", [...(latest.get(r.id)?.values() ?? [])], decisionOf.get(r.id), alias)
        );
        controller.enqueue(encoder.encode(`${lines.join("\n")}\n`));
      }
    });
    return new Response(stream, {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "content-disposition": 'attachment; filename="pii-verified.jsonl"'
      }
    });
  });
}

function exportLine(
  item: Item,
  state: VerifyState,
  revisions: AnnotationRevision[],
  decision: Decision | undefined,
  alias: Map<string, string>
): string {
  const original = originalEntities(item);
  const final = decision?.action === "approve" && decision.payload ? fromPiiPayload(decision.payload) : null;
  const known = new Map(original.map((e) => [entitiesKey([e]), e]));
  // Unchanged spans keep their extra dataset fields (mention_id, persona_id).
  const entities = final
    ? sortEntities(final.entities).map((e) => known.get(entitiesKey([e])) ?? { ...e, mention_id: null, persona_id: null })
    : original;
  const answers = revisions.map((r) => ({ name: alias.get(r.actorId) ?? "R?", ...fromPiiPayload(r.payload) }));
  return JSON.stringify({
    ...item.content,
    entities,
    masked_text: buildMaskedText(String(item.content.text ?? ""), entities),
    verification: {
      status: state,
      masks_changed: state === "verified" && entitiesKey(original) !== entitiesKey(entities),
      sentence_ok: state === "verified" ? (final?.sentenceOk ?? true) : null,
      suggested_text: state === "verified" ? final?.sentenceFix || null : null,
      reviewers: answers.map((a) => a.name),
      comments: [
        ...answers.filter((a) => a.comment).map((a) => ({ by: a.name, text: a.comment })),
        ...(decision?.reason ? [{ by: "decision", text: decision.reason }] : [])
      ]
    }
  });
}
