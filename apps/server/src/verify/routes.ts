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
  type Project,
  type SampleField,
  type TagValues
} from "@sorot/core";
import { appendActivityTx } from "../audit.js";
import type { UserRecord } from "../auth/service.js";
import type { AsyncTxQuery, DbPort, SqlParam } from "../db/port.js";
import type { FileStorePort } from "../files/port.js";
import { readSourceRows, sourceOf } from "../datasets.js";
import { piiItemFromRow } from "./import.js";
import { ApiError, parse, type Entered as Ctx, type Row, type VerifyApi } from "./context.js";
import { registerFormulaRoutes } from "./formulas.js";
import { agreedTags, missingTags, organizerTags, readTags, readableTags, registerTagRoutes, rowTags, sampleFields, saveLabelSet, tagFilter } from "./tags.js";
import { registerThreadRoutes } from "./threads.js";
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
const FEED_PAGE = 30;
const EXCERPT = 280;
const MIN_PAIRS = 20;

type Guard =
  | { ok: true; actor: Actor | null; user: UserRecord | null }
  | { ok: false; response: Response };

interface Deps {
  db: DbPort;
  hmacKey: string;
  guard: (c: Context, action: PolicyAction, projectId: string) => Promise<Guard>;
  files?: FileStorePort;
}

const MAX_LABELS = 200;
const MAX_MIN_REVIEWERS = 5;
const CUSTOM_LABEL_COLOR = "#DCC8FF";

export function originalEntities(item: Item): PiiEntity[] {
  return (item.content.entities as PiiEntity[] | undefined) ?? [];
}

function readAnswer(body: Partial<PiiAnswer>, item: Item, complete: boolean, fields: SampleField[]): PiiAnswer {
  const answered = typeof body.maskOk === "boolean" && typeof body.sentenceOk === "boolean";
  if (!Array.isArray(body.entities) || (complete && !answered)) throw new ApiError(400, "incomplete_answer");
  const entities = body.entities.map(({ start, end, label, text, action }) => ({ start, end, label, text, action }));
  const problem = findPiiProblem(String(item.content.text ?? ""), entities);
  if (problem) throw new ApiError(400, problem);
  const text = String(item.content.text ?? "");
  const tags = readTags(fields, body.tags);
  const fix = String(body.sentenceFix ?? "").slice(0, 20_000);
  return {
    entities: sortEntities(entities),
    maskOk: typeof body.maskOk === "boolean" ? body.maskOk : null,
    sentenceOk: typeof body.sentenceOk === "boolean" ? body.sentenceOk : null,
    sentenceFix: body.sentenceOk === false && fix.trim() && fix !== text ? fix : "",
    comment: String(body.comment ?? "").trim().slice(0, 4000),
    ...(Object.keys(tags).length > 0 ? { tags } : {})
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
  const cte = stateCte(projectId, minReviewers, [itemId]);
  const row = (yield q.get<{ state: VerifyState }>(`WITH ${cte.sql} SELECT state FROM state`, cte.params)) as
    | { state: VerifyState }
    | undefined;
  if (!row) throw new ApiError(404, "not_found");
  return row.state;
}

/** "LABEL LABEL" for each stretch both people marked, and "-" where only one of them did. */
function pairLabels(a: PiiAnswer, b: PiiAnswer): string[] {
  const rest = [...b.entities];
  const out = a.entities.map((x) => {
    const at = rest.findIndex((y) => y.start < x.end && x.start < y.end);
    return `${x.label} ${at < 0 ? "-" : rest.splice(at, 1)[0]!.label}`;
  });
  return [...out, ...rest.map((y) => `- ${y.label}`)];
}

/** The start of a long row, with the marks that fit in it. */
function excerpt(item: Item, entities: readonly PiiEntity[]) {
  const chars = Array.from(String(item.content.text ?? ""));
  return {
    text: chars.slice(0, EXCERPT).join(""),
    cut: chars.length > EXCERPT,
    entities: entities.filter((e) => e.end <= EXCERPT).map(({ start, end, label, text, action }) => ({ start, end, label, text, action }))
  };
}

export function registerVerifyRoutes(app: Hono, { db, hmacKey, guard, files }: Deps): void {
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

  type Entered = Ctx;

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

  // People who ask at the same moment share one answer instead of queueing for the database.
  const running = new Map<string, Promise<unknown>>();
  function shared<T>(key: string, work: () => Promise<T>): Promise<T> {
    const known = running.get(key) as Promise<T> | undefined;
    if (known) return known;
    const result = work().finally(() => running.delete(key));
    running.set(key, result);
    return result;
  }

  interface Split {
    name: string;
    count: number;
    from: number;
    to: number;
  }
  // Rows never change after an import, so facts about all of them are worked out once per import, not on every visit.
  const perImport = new Map<string, Promise<unknown>>();
  async function oncePerImport<T>(projectId: string, what: string, work: () => Promise<T>): Promise<T> {
    const last = await db.get<{ last: number | null }>("SELECT MAX(position) AS last FROM items WHERE project_id = ?", [projectId]);
    const key = `${projectId}:${what}:${last?.last ?? -1}`;
    const known = perImport.get(key) as Promise<T> | undefined;
    if (known) return known;
    const result = work();
    perImport.set(key, result);
    result.catch(() => perImport.delete(key));
    return result;
  }
  const splitsOf = (projectId: string) =>
    oncePerImport(projectId, "splits", async () => {
      const rows = await db.all<Split>(
        `SELECT COALESCE(split, 'train') AS name, COUNT(*) AS count, MIN(position) AS "from", MAX(position) AS "to"
         FROM items WHERE project_id = ? GROUP BY COALESCE(split, 'train') ORDER BY MIN(position)`,
        [projectId]
      );
      return rows.map((r) => ({ name: r.name, count: Number(r.count), from: Number(r.from), to: Number(r.to) }));
    });
  /** Splits are imported one after the other, so a range of positions finds one without reading each row. */
  function inSplit(split: Split | undefined): { sql: string; params: SqlParam[] } {
    if (!split) return { sql: "1 = 0", params: [] };
    if (split.to - split.from + 1 === split.count) return { sql: "i.position BETWEEN ? AND ?", params: [split.from, split.to] };
    return { sql: "COALESCE(i.split, 'train') = ?", params: [split.name] };
  }

  route("get", "/summary", "annotation.read_own", async (c, ctx) => {
    const cte = stateCte(ctx.projectId, ctx.minReviewers);
    const splits = await splitsOf(ctx.projectId);
    const testSplit = splits.find((x) => x.name === "test");
    const test = inSplit(testSplit);
    // One pass over the answers gives both the row states and what each person did.
    type Tally = { kind: string; key: string; outcome: string | null; n: number; test: number | null; last: string | null };
    const tally = await shared(`${ctx.projectId}:${ctx.minReviewers}`, () =>
      db.all<Tally>(
        `WITH ${cte.sql}
         SELECT 'state' AS kind, s.state AS key, NULL AS outcome, COUNT(*) AS n, SUM(CASE WHEN ${test.sql} THEN 1 ELSE 0 END) AS test, NULL AS last
         FROM state s JOIN items i ON i.id = s.item_id GROUP BY s.state
         UNION ALL SELECT 'person', actor_id, outcome, COUNT(*), NULL, MAX(created_at) FROM fresh GROUP BY actor_id, outcome`,
        [...cte.params, ...test.params]
      )
    );
    const states = tally.filter((x) => x.kind === "state").map((x) => ({ state: x.key, n: x.n, test: x.test }));
    const answered = tally.filter((x) => x.kind === "person").map((x) => ({ id: x.key, outcome: x.outcome, n: x.n, last: x.last ?? "" }));
    const count = (state: VerifyState, key: "n" | "test" = "n") => Number(states.find((x) => x.state === state)?.[key] ?? 0);
    const total = splits.reduce((sum, x) => sum + x.count, 0);
    const mine = await db.get<{ n: number }>(
      "SELECT COUNT(DISTINCT item_id) AS n FROM annotation_revisions WHERE project_id = ? AND actor_id = ? AND submitted = 1",
      [ctx.projectId, ctx.actor.id]
    );
    return c.json({
      minReviewers: ctx.minReviewers,
      total,
      decision: count("decision"),
      verified: count("verified"),
      open: total - count("decision") - count("verified"),
      test: { total: testSplit?.count ?? 0, verified: count("verified", "test") },
      mine: Number(mine?.n ?? 0),
      team: canManage(ctx) ? await teamProgress(ctx, answered) : null
    });
  });

  const CHART_DAYS = 14;
  async function teamProgress(ctx: Entered, answered: Array<{ id: string; outcome: string | null; n: number; last: string }>) {
    const held = await db.all<{ id: string; n: number }>(
      "SELECT annotator_id AS id, COUNT(*) AS n FROM assignments WHERE project_id = ? GROUP BY annotator_id",
      [ctx.projectId]
    );
    const since = new Date(Date.now() - CHART_DAYS * 86_400_000).toISOString();
    // By hour in UTC, so each viewer's browser can group them into its own days.
    const hours = await db.all<{ hour: string; n: number }>(
      `SELECT SUBSTR(created_at, 1, 13) AS hour, COUNT(DISTINCT item_id) AS n FROM annotation_revisions
       WHERE project_id = ? AND submitted = 1 AND created_at > ? GROUP BY SUBSTR(created_at, 1, 13) ORDER BY 1`,
      [ctx.projectId, since]
    );
    const names = await memberNames(db);
    const ids = [...new Set([...held.map((h) => h.id), ...answered.map((x) => x.id)])];
    const people = ids.map((id) => {
      const own = answered.filter((x) => x.id === id);
      const done = own.reduce((sum, x) => sum + Number(x.n), 0);
      return {
        id,
        name: names.get(id) ?? id,
        done,
        clean: own.reduce((sum, x) => sum + (x.outcome === "clean" ? Number(x.n) : 0), 0),
        waiting: Math.max(0, Number(held.find((h) => h.id === id)?.n ?? 0) - done),
        last: own.map((x) => x.last).sort().at(-1) ?? null
      };
    });
    return {
      people: people.sort((x, y) => y.done - x.done),
      hours: hours.map((h) => ({ hour: `${h.hour}:00:00.000Z`, n: Number(h.n) }))
    };
  }

  const MAX_FINDS = 1000;
  const LEARN_ROWS = 3;
  /** What I did myself, for my own start page. Others' answers never appear here; decisions do, once they are final. */
  route("get", "/me", "annotation.submit", async (c, ctx) => {
    const me = [ctx.projectId, ctx.actor.id];
    const latest = `SELECT * FROM (SELECT id, item_id, outcome, created_at, data_json,
        ROW_NUMBER() OVER (PARTITION BY item_id ORDER BY created_at DESC, id DESC) AS nth
      FROM annotation_revisions WHERE project_id = ? AND actor_id = ? AND submitted = 1) x WHERE nth = 1`;
    const since = new Date(Date.now() - CHART_DAYS * 86_400_000).toISOString();
    const [outcomes, hours, waiting, corrected, decided] = await Promise.all([
      db.all<{ outcome: string; n: number }>(`SELECT outcome, COUNT(*) AS n FROM (${latest}) l GROUP BY outcome`, me),
      db.all<{ hour: string; n: number }>(
        `SELECT SUBSTR(created_at, 1, 13) AS hour, COUNT(*) AS n FROM (${latest}) l WHERE created_at > ? GROUP BY SUBSTR(created_at, 1, 13) ORDER BY 1`,
        [...me, since]
      ),
      db.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM assignments a WHERE a.project_id = ? AND a.annotator_id = ?
           AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.item_id = a.item_id AND d.action = 'approve')
           AND NOT EXISTS (
             SELECT 1 FROM annotation_revisions r WHERE r.item_id = a.item_id AND r.actor_id = a.annotator_id AND r.submitted = 1
               AND r.created_at > COALESCE((SELECT MAX(d.created_at) FROM decisions d
                 WHERE d.item_id = a.item_id AND d.action = 'request_revision'), ''))`,
        me
      ),
      db.all<{ mine: string; item: string }>(
        `SELECT l.data_json AS mine, i.data_json AS item FROM (${latest}) l JOIN items i ON i.id = l.item_id
         WHERE l.outcome <> 'clean' ORDER BY l.created_at DESC LIMIT ${MAX_FINDS}`,
        me
      ),
      db.all<{ mine: string; item: string; final: string }>(
        `SELECT l.data_json AS mine, i.data_json AS item, d.data_json AS final FROM (${latest}) l
         JOIN items i ON i.id = l.item_id JOIN decisions d ON d.item_id = l.item_id AND d.action = 'approve'
         ORDER BY d.created_at DESC LIMIT ${MAX_FINDS}`,
        me
      )
    ]);
    const answerOf = (json: string) => fromPiiPayload((JSON.parse(json) as { payload?: AnnotationRevision["payload"] }).payload ?? []);
    const finds = { missed: 0, label: 0, visible: 0, boundary: 0, sentence: 0 };
    for (const row of corrected) {
      const item = JSON.parse(row.item) as Item;
      const mine = answerOf(row.mine);
      if (mine.sentenceFix || mine.sentenceOk === false) finds.sentence += 1;
      for (const d of comparePii({ ...mine, entities: originalEntities(item) }, mine).differences) {
        const hides = (m: { action: string } | null) => m?.action === "mask";
        if (hides(d.b) && !hides(d.a)) finds.missed += 1;
        else if (hides(d.a) && !hides(d.b)) finds.visible += 1;
        else if (d.a && d.b && d.a.label !== d.b.label) finds.label += 1;
        else if (d.a && d.b) finds.boundary += 1;
      }
    }
    const compared = decided
      .filter((row) => (JSON.parse(row.final) as Decision).payload)
      .map((row) => ({ text: String((JSON.parse(row.item) as Item).content.text ?? ""), ...comparePii(answerOf(row.mine), answerOf(row.final)) }));
    const other = compared.filter((x) => x.differences.length > 0);
    return c.json({
      waiting: Number(waiting?.n ?? 0),
      outcomes: Object.fromEntries(outcomes.map((o) => [o.outcome, Number(o.n)])),
      hours: hours.map((h) => ({ hour: `${h.hour}:00:00.000Z`, n: Number(h.n) })),
      finds,
      decisions: { same: compared.length - other.length, other: other.length, learn: other.slice(0, LEARN_ROWS).map(({ text, differences }) => ({ text, differences })) }
    });
  });

  /** How many rows carry each label in the dataset itself. */
  route("get", "/label-counts", "project.manage", async (c, ctx) => {
    const rows = await oncePerImport(ctx.projectId, "labels", () =>
      db.all<{ label: string; n: number }>(
        db.dialect === "postgres"
          ? `SELECT e->>'label' AS label, COUNT(DISTINCT i.id) AS n FROM items i,
               json_array_elements(i.data_json::json #> '{content,entities}') e WHERE i.project_id = ? GROUP BY 1 ORDER BY 2 DESC, 1`
          : `SELECT json_extract(e.value, '$.label') AS label, COUNT(DISTINCT i.id) AS n FROM items i,
               json_each(i.data_json, '$.content.entities') e WHERE i.project_id = ? GROUP BY 1 ORDER BY 2 DESC, 1`,
        [ctx.projectId]
      )
    );
    return c.json({ labels: rows.map((r) => ({ label: r.label, n: Number(r.n) })) });
  });

  /** Rows I was given and have not answered yet: others' answers to them stay hidden from me. */
  async function stillBlind(ctx: Entered, itemIds: string[]): Promise<Set<string>> {
    if (itemIds.length === 0) return new Set();
    const rows = await db.all<{ item_id: string }>(
      `SELECT a.item_id FROM assignments a WHERE a.annotator_id = ? AND a.item_id IN (${itemIds.map(() => "?").join(", ")})
         AND NOT EXISTS (SELECT 1 FROM annotation_revisions r WHERE r.item_id = a.item_id AND r.actor_id = a.annotator_id AND r.submitted = 1)`,
      [ctx.actor.id, ...itemIds]
    );
    return new Set(rows.map((r) => r.item_id));
  }

  /** Checks and decisions as they come in, newest first. */
  route("get", "/feed", "project.manage", async (c, ctx) => {
    const who = c.req.query("who") ?? "";
    const what = c.req.query("what") ?? "";
    const [beforeAt = "", beforeId = ""] = (c.req.query("before") ?? "").split("|");
    const kinds: Record<string, string> = {
      clean: "x.what = 'clean'",
      changed: "x.what IN ('changed', 'flagged')",
      decision: "x.kind = 'decision'"
    };
    const events = await db.all<{ id: string; item_id: string; actor_id: string; created_at: string; what: string; kind: string }>(
      `SELECT x.* FROM (
         SELECT id, item_id, actor_id, created_at, outcome AS what, 'check' AS kind FROM annotation_revisions WHERE project_id = ? AND submitted = 1
         UNION ALL SELECT id, item_id, reviewer_id, created_at, action, 'decision' FROM decisions WHERE project_id = ?
       ) x WHERE ${Object.hasOwn(kinds, what) ? kinds[what] : "1 = 1"} ${who ? "AND x.actor_id = ?" : ""}
         ${beforeAt ? "AND (x.created_at, x.id) < (?, ?)" : ""}
       ORDER BY x.created_at DESC, x.id DESC LIMIT ${FEED_PAGE}`,
      [ctx.projectId, ctx.projectId, ...(who ? [who] : []), ...(beforeAt ? [beforeAt, beforeId] : [])]
    );
    const itemIds = [...new Set(events.map((e) => e.item_id))];
    const marks = itemIds.map(() => "?").join(", ");
    const revisionIds = events.filter((e) => e.kind === "check").map((e) => e.id);
    const items = itemIds.length ? await db.all<Row>(`SELECT data_json FROM items WHERE id IN (${marks})`, itemIds) : [];
    const revisions = revisionIds.length
      ? await db.all<Row>(`SELECT data_json FROM annotation_revisions WHERE id IN (${revisionIds.map(() => "?").join(", ")})`, revisionIds)
      : [];
    const itemOf = new Map(items.map((r) => parse<Item>(r)).map((i) => [i.id, i]));
    const answerOf = new Map(revisions.map((r) => parse<AnnotationRevision>(r)).map((r) => [r.id, fromPiiPayload(r.payload)]));
    const names = await memberNames(db);
    const blind = await stillBlind(ctx, itemIds);
    const last = events.at(-1);
    return c.json({
      events: events.map((e) => {
        const item = itemOf.get(e.item_id)!;
        const hidden = blind.has(e.item_id);
        const answer = answerOf.get(e.id);
        return {
          id: e.id,
          itemId: e.item_id,
          who: names.get(e.actor_id) ?? e.actor_id,
          at: e.created_at,
          kind: e.kind,
          what: hidden ? "hidden" : e.what,
          comment: hidden ? "" : (answer?.comment ?? ""),
          ...excerpt(item, hidden || !answer ? originalEntities(item) : answer.entities)
        };
      }),
      next: events.length === FEED_PAGE && last ? `${last.created_at}|${last.id}` : null
    });
  });

  /** Everything known about one row. */
  route("get", "/items/:iid", "project.manage", async (c, ctx) => {
    const itemId = c.req.param("iid") ?? "";
    const row = await db.get<Row>("SELECT data_json FROM items WHERE id = ? AND project_id = ?", [itemId, ctx.projectId]);
    if (!row) throw new ApiError(404, "not_found");
    const item = parse<Item>(row);
    const cte = stateCte(ctx.projectId, ctx.minReviewers, [itemId]);
    const state = await db.get<{ state: VerifyState }>(`WITH ${cte.sql} SELECT state FROM state`, cte.params);
    const blind = (await stillBlind(ctx, [itemId])).size > 0;
    const revisions = blind
      ? []
      : await db.all<Row>("SELECT data_json FROM annotation_revisions WHERE item_id = ? AND submitted = 1 ORDER BY created_at, id", [itemId]);
    const decisions = blind ? [] : await db.all<Row>("SELECT data_json FROM decisions WHERE item_id = ? ORDER BY created_at, id", [itemId]);
    const names = await memberNames(db);
    const fields = await sampleFields(db, ctx.projectId);
    const latest = new Map(revisions.map((r) => parse<AnnotationRevision>(r)).map((r) => [r.actorId, r]));
    const decision = decisions.map((d) => parse<Decision>(d)).at(-1);
    return c.json({
      id: item.id,
      externalId: item.externalId,
      split: item.batch,
      text: String(item.content.text ?? ""),
      original: originalEntities(item).map(({ start, end, label, text, action }) => ({ start, end, label, text, action })),
      state: state?.state ?? "open",
      blind,
      fields: fields.filter((f) => !f.archived),
      tags: rowTags(fields, item, (await organizerTags(db, [itemId])).get(itemId)),
      answers: [...latest.values()].map((r) => ({
        id: r.id,
        who: names.get(r.actorId) ?? r.actorId,
        at: r.createdAt,
        answer: fromPiiPayload(r.payload)
      })),
      history: [
        ...revisions.map((r) => parse<AnnotationRevision>(r)).map((r) => ({ id: r.id, who: r.actorId, at: r.createdAt, answer: fromPiiPayload(r.payload) })),
        ...decisions.map((d) => parse<Decision>(d)).flatMap((d) =>
          d.payload ? [{ id: d.id, who: d.reviewerId, at: d.createdAt, answer: fromPiiPayload(d.payload) }] : []
        )
      ]
        .sort((x, y) => (x.at < y.at ? -1 : 1))
        .map((v) => ({ ...v, who: names.get(v.who) ?? v.who })),
      decision: decision
        ? {
            who: names.get(decision.reviewerId) ?? decision.reviewerId,
            at: decision.createdAt,
            action: decision.action,
            reason: decision.reason ?? "",
            answer: decision.payload ? fromPiiPayload(decision.payload) : null
          }
        : null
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
      yield* saveLabelSet(q, ctx.projectId, next);
      yield* audit(q, ctx, "label.added", null);
      return next;
    });
    return c.json({ labelSet, name });
  });

  // Hands out rows on demand, so fast and late-joining reviewers never wait on a fixed split.
  route("post", "/next", "annotation.submit", async (c, ctx) => {
    const me = ctx.actor.id;
    const { claim } = (await c.req.json()) as { claim?: boolean };
    if (files && claim) {
      const source = await sourceOf(db, ctx.projectId);
      if (source) {
        const stored = Number((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE project_id = ?", [ctx.projectId]))?.n ?? 0);
        if (stored < source.rowCount) {
          const start = source.claimCursor ?? stored;
          const raw = await readSourceRows(db, files, source, start, BATCH_SIZE);
          const doubled = new Set(source.doubleChecked ?? []);
          const testRows = source.testRows ?? Number((await db.get<{ n: number }>("SELECT row_count AS n FROM dataset_files WHERE source_id = ? ORDER BY object_key LIMIT 1", [source.id]))?.n ?? 0);
          for (const [i, row] of raw.entries()) {
            const parsed = {
              ...row,
              entities: typeof row.entities === "string" ? JSON.parse(row.entities) : row.entities,
              hard_negatives: typeof row.hard_negatives === "string" ? JSON.parse(row.hard_negatives) : row.hard_negatives
            } as Record<string, unknown> & { entities: unknown; hard_negatives: unknown; record_id?: unknown };
            const split = start + i < testRows ? "test" : "train";
            const recordId = typeof parsed.record_id === "string" ? parsed.record_id : "";
            const slots = doubled.has(recordId) ? 2 : 1;
            const item = piiItemFromRow(ctx.projectId, start + i, parsed, split, slots);
            const search = `${item.externalId ?? ""} ${typeof item.content.text === "string" ? item.content.text : ""}`.toLowerCase();
            await db.run(
              `INSERT INTO items (id, project_id, external_id, position, slots, split, search_text, row_state, data_json)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)
               ON CONFLICT (project_id, external_id) DO NOTHING`,
              [item.id, ctx.projectId, item.externalId, start + i, slots, split, search, JSON.stringify(item)]
            );
          }
          await db.run("UPDATE dataset_sources SET claim_cursor = ? WHERE id = ?", [Math.min(source.rowCount, start + raw.length), source.id]);
        }
      }
    }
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
      ...(await tasksFor(ctx.projectId, rows, me)),
      batch: latest.filter((at) => at === latest[0]).length
    });
  });

  /** The rows with my latest answer and any reason they were sent back, in the same few queries however many rows there are. */
  async function tasksFor(projectId: string, rows: Row[], actorId: string) {
    const items = rows.map((r) => parse<Item>(r));
    if (items.length === 0) return { tasks: [], fields: [] };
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
    const fields = (await sampleFields(db, projectId)).filter((f) => !f.archived && f.visibleToAnnotator);
    const given = await organizerTags(db, ids);
    const lastAnswer = new Map(mine.map((r) => [r.item_id, r]));
    const lastDecision = new Map(decided.map((r) => [r.item_id, r]));
    const tasks = items.map((item) => {
      const last = lastAnswer.get(item.id);
      const back = lastDecision.get(item.id);
      const revision = last ? parse<AnnotationRevision>(last) : null;
      const decision = back ? parse<Decision>(back) : null;
      return {
        item,
        parentId: revision?.id ?? null,
        saved: revision ? { answer: fromPiiPayload(revision.payload), submitted: revision.submittedAt !== null } : null,
        returnedReason: decision?.action === "request_revision" ? decision.reason : null,
        tags: rowTags(fields, item, given.get(item.id))
      };
    });
    return { tasks, fields };
  }

  // Every row I was given, oldest batch first, so I can move back and forth and correct a slip until someone approves it.
  route("get", "/rows", "annotation.submit", async (c, ctx) => {
    const rows = await db.all<Row & { id: string; position: number; done: number; outcome: string | null }>(
      `SELECT i.id, i.position, a.data_json, CASE WHEN EXISTS (
         SELECT 1 FROM annotation_revisions r WHERE r.item_id = i.id AND r.actor_id = ? AND r.submitted = 1
           AND r.created_at > COALESCE((SELECT MAX(d.created_at) FROM decisions d
             WHERE d.item_id = i.id AND d.action = 'request_revision'), '')) THEN 1 ELSE 0 END AS done,
         (SELECT r.outcome FROM annotation_revisions r WHERE r.item_id = i.id AND r.actor_id = a.annotator_id AND r.submitted = 1
          ORDER BY r.created_at DESC, r.id DESC LIMIT 1) AS outcome
       FROM assignments a JOIN items i ON i.id = a.item_id
       WHERE a.project_id = ? AND a.annotator_id = ?
         AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.item_id = i.id AND d.action = 'approve')`,
      [ctx.actor.id, ctx.projectId, ctx.actor.id]
    );
    // A batch shares one timestamp.
    const given = rows
      .map((r) => ({ id: r.id, done: Number(r.done) === 1, clean: r.outcome === "clean", position: Number(r.position), at: parse<{ createdAt: string }>(r).createdAt }))
      .sort((x, y) => (x.at < y.at ? -1 : x.at > y.at ? 1 : x.position - y.position));
    const newest = given.at(-1)?.at;
    return c.json({ rows: given.map(({ id, done, clean, at }) => ({ id, done, clean, latest: at === newest })) });
  });

  // How each of my rows starts, for the row list of the Advanced screen.
  route("get", "/row-texts", "annotation.submit", async (c, ctx) => {
    const rows = await db.all<Row & { id: string }>(
      `SELECT i.id, i.data_json FROM items i JOIN assignments a ON a.item_id = i.id AND a.annotator_id = ?
       WHERE i.project_id = ? AND NOT EXISTS (SELECT 1 FROM decisions d WHERE d.item_id = i.id AND d.action = 'approve')`,
      [ctx.actor.id, ctx.projectId]
    );
    return c.json({ texts: Object.fromEntries(rows.map((r) => [r.id, [...String(parse<Item>(r).content.text ?? "")].slice(0, 80).join("")])) });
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
    return c.json(await tasksFor(ctx.projectId, rows, ctx.actor.id));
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

    const fields = await sampleFields(db, ctx.projectId);
    const saved = await db.tx(function* (q) {
      const itemRow = (yield q.get<Row>(
        `SELECT i.data_json FROM items i JOIN assignments a ON a.item_id = i.id AND a.annotator_id = ?
         WHERE i.id = ? AND i.project_id = ?`,
        [ctx.actor.id, itemId, ctx.projectId]
      )) as Row | undefined;
      if (!itemRow) throw new ApiError(404, "not_assigned");
      const item = parse<Item>(itemRow);
      const answer = readAnswer(body, item, kind === "submit", fields);
      const outcome = piiOutcome(originalEntities(item), answer);
      if (kind === "submit") {
        // Editing the masks means the original ones were not right.
        if (outcome === "changed" && answer.maskOk) throw new ApiError(400, "changed_masks_marked_correct");
        if (needsPiiComment(originalEntities(item), answer)) throw new ApiError(400, "comment_required");
        if (missingTags(fields, answer)) throw new ApiError(400, "tags_required");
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
    const answers = new Map<string, AnnotationRevision[]>();
    if (rows.length > 0) {
      const some = stateCte(ctx.projectId, ctx.minReviewers, rows.map((r) => r.id));
      const found = await db.all<Row>(
        `WITH ${some.sql} SELECT r.data_json FROM fresh f JOIN annotation_revisions r ON r.id = f.id ORDER BY r.created_at, r.id`,
        some.params
      );
      for (const rev of found.map((r) => parse<AnnotationRevision>(r))) answers.set(rev.itemId, [...(answers.get(rev.itemId) ?? []), rev]);
    }
    const reviewerTagFields = (await sampleFields(db, ctx.projectId)).filter((f) => !f.archived && f.filledBy === "annotator");
    const tasks = rows.map((row) => ({
      item: parse<Item>(row),
      answers: (answers.get(row.id) ?? []).map((rev, i) => ({ id: rev.id, name: `R${i + 1}`, answer: fromPiiPayload(rev.payload) }))
    }));
    return c.json({ tasks, fields: reviewerTagFields, next: rows.length === DECISION_PAGE ? Number(rows.at(-1)!.position) : null });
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
    const fields = await sampleFields(db, ctx.projectId);
    await db.tx(function* (q) {
      if ((yield q.get("SELECT id FROM decisions WHERE id = ? AND item_id = ? AND reviewer_id = ?", [id, itemId, ctx.actor.id])) as unknown) {
        return;
      }
      const row = (yield q.get<Row>("SELECT data_json FROM items WHERE id = ? AND project_id = ?", [itemId, ctx.projectId])) as Row | undefined;
      if (!row) throw new ApiError(404, "not_found");
      const own = (yield q.get("SELECT id FROM annotation_revisions WHERE item_id = ? AND actor_id = ? LIMIT 1", [itemId, ctx.actor.id])) as unknown;
      if (own) throw new ApiError(403, "self_review");
      if ((yield* itemState(q, ctx.projectId, ctx.minReviewers, itemId)) !== "decision") throw new ApiError(409, "already_decided");
      const cte = stateCte(ctx.projectId, ctx.minReviewers, [itemId]);
      const current = (yield q.all<{ id: string }>(`WITH ${cte.sql} SELECT id FROM fresh`, cte.params)) as Array<{ id: string }>;
      const seen = new Set(body.basedOn ?? []);
      if (seen.size !== current.length || current.some((r) => !seen.has(r.id))) throw new ApiError(409, "changed_elsewhere");

      const payload = action === "approve" ? toPiiPayload(readAnswer(body, parse<Item>(row), true, fields)) : undefined;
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

  // One numbered page of rows, with how many match in total.
  route("get", "/items", "project.manage", async (c, ctx) => {
    const page = Math.max(1, Math.min(1_000_000, Math.trunc(Number(c.req.query("page") ?? 1)) || 1));
    const state = c.req.query("state") ?? "";
    const label = c.req.query("label") ?? "";
    const split = c.req.query("split") ?? "";
    const [tagId = "", ...rest] = (c.req.query("tag") ?? "").split("|");
    const tagValue = rest.join("|"); // A dataset value may contain one itself.
    const tagField = tagId ? (await sampleFields(db, ctx.projectId)).find((f) => f.id === tagId) : undefined;
    const search = (c.req.query("q") ?? "").trim().toLowerCase();
    const splits = await splitsOf(ctx.projectId);
    const where: string[] = ["i.project_id = ?"];
    const params: SqlParam[] = [ctx.projectId];
    const like = (text: string) => `%${text.replace(/[!%_]/g, "!$&")}%`;
    if (split) {
      const range = inSplit(splits.find((x) => x.name === split));
      where.push(range.sql);
      params.push(...range.params);
    }
    if (label) {
      where.push("i.data_json LIKE ? ESCAPE '!'");
      params.push(like(`"label":${JSON.stringify(label)}`));
    }
    if (search) {
      where.push("COALESCE(i.search_text, LOWER(i.data_json)) LIKE ? ESCAPE '!'");
      params.push(like(search));
    }
    if (tagField && tagValue) {
      const tagged = tagFilter(tagField, tagValue);
      where.push(tagged.sql);
      params.push(...tagged.params);
    }
    if (state) {
      where.push("COALESCE(s.state, 'open') = ?");
      params.push(state);
    }
    const cte = stateCte(ctx.projectId, ctx.minReviewers);
    const from = state ? "items i LEFT JOIN state s ON s.item_id = i.id" : "items i";
    const head = state ? `WITH ${cte.sql} ` : "";
    const headParams = state ? cte.params : [];
    const filtered = Boolean(state || label || search || (tagField && tagValue));
    const total = filtered
      ? Number((await db.get<{ n: number }>(`${head}SELECT COUNT(*) AS n FROM ${from} WHERE ${where.join(" AND ")}`, [...headParams, ...params]))?.n ?? 0)
      : splits.filter((x) => !split || x.name === split).reduce((sum, x) => sum + x.count, 0);
    const rows = await db.all<Row & { id: string; position: number }>(
      `${head}SELECT i.id, i.position, i.data_json FROM ${from} WHERE ${where.join(" AND ")}
       ORDER BY i.position LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`,
      [...headParams, ...params]
    );
    const some = rows.length > 0 ? stateCte(ctx.projectId, ctx.minReviewers, rows.map((r) => r.id)) : null;
    const states = some
      ? await db.all<{ item_id: string; state: VerifyState; n: number | null }>(
          `WITH ${some.sql} SELECT s.item_id, s.state, a.n FROM state s LEFT JOIN agg a ON a.item_id = s.item_id`,
          some.params
        )
      : [];
    const stateOf = new Map(states.map((x) => [x.item_id, x]));
    return c.json({
      total,
      pages: Math.max(1, Math.ceil(total / PAGE)),
      splits: splits.map(({ name, count }) => ({ name, count })),
      items: rows.map((r) => {
        const item = parse<Item>(r);
        const found = stateOf.get(r.id);
        return {
          id: item.id,
          number: Number(r.position) + 1,
          externalId: item.externalId,
          split: item.batch,
          state: found?.state ?? "open",
          checks: Number(found?.n ?? 0),
          labels: [...new Set(originalEntities(item).map((e) => e.label))],
          ...excerpt(item, originalEntities(item))
        };
      })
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
    const byItem = new Map<string, { need: number; answers: Array<{ actorId: string; at: string; guideline: number; seconds: number; answer: PiiAnswer }> }>();
    for (const r of rows) {
      const rev = parse<AnnotationRevision>(r);
      const entry = byItem.get(r.item_id) ?? { need: Math.max(Number(r.slots), ctx.minReviewers), answers: [] };
      entry.answers.push({ actorId: rev.actorId, at: rev.createdAt, guideline: rev.guidelineVersion, seconds: rev.seconds, answer: fromPiiPayload(rev.payload) });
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
    // The same person always comes first in a pair, so the label table does not mix up its rows and columns.
    const pairs = [...(await firstAnswers(ctx)).values()]
      .map((r) => [...r.answers].sort((x, y) => (x.actorId < y.actorId ? -1 : 1)).map((a) => a.answer))
      .filter((l) => l.length >= 2);
    const labelPairs = new Map<string, number>();
    let exact = 0;
    let shared = 0;
    let spans = 0;
    const mask = { yes: 0, no: 0, split: 0 };
    const sentence = { yes: 0, no: 0, split: 0 };
    for (const [a, b] of pairs as Array<[PiiAnswer, PiiAnswer]>) {
      if (entitiesKey(a.entities) === entitiesKey(b.entities)) exact += 1;
      for (const key of pairLabels(a, b)) labelPairs.set(key, (labelPairs.get(key) ?? 0) + 1);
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
      sentence,
      labels: [...labelPairs].map(([key, n]) => ({ a: key.split(" ")[0]!, b: key.split(" ")[1]!, n }))
    });
  });

  const api: VerifyApi = { db, route, audit, canManage, stillBlind };
  registerThreadRoutes(api);
  registerTagRoutes(api);
  registerFormulaRoutes(api, firstAnswers);

  route("get", "/export", "project.export", async (c, ctx) => {
    await db.tx(function* (q) {
      yield* audit(q, ctx, "project.exported", null);
    });
    const ids = await db.all<{ actor_id: string }>(
      "SELECT DISTINCT actor_id FROM annotation_revisions WHERE project_id = ? ORDER BY actor_id",
      [ctx.projectId]
    );
    const alias = new Map(ids.map((r, i) => [r.actor_id, `R${i + 1}`]));
    const fields = (await sampleFields(db, ctx.projectId)).filter((f) => !f.archived);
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
        const tags = fields.some((f) => f.filledBy === "organizer") ? await organizerTags(db, rows.map((r) => r.id)) : new Map<string, TagValues>();
        const lines = rows.map((r) =>
          exportLine(parse<Item>(r), stateOf.get(r.id) ?? "open", [...(latest.get(r.id)?.values() ?? [])], decisionOf.get(r.id), alias, fields, tags.get(r.id))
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
  alias: Map<string, string>,
  fields: SampleField[],
  organizer: TagValues | undefined
): string {
  const original = originalEntities(item);
  const final = decision?.action === "approve" && decision.payload ? fromPiiPayload(decision.payload) : null;
  const known = new Map(original.map((e) => [entitiesKey([e]), e]));
  // Unchanged spans keep their extra dataset fields (mention_id, persona_id).
  const entities = final
    ? sortEntities(final.entities).map((e) => known.get(entitiesKey([e])) ?? { ...e, mention_id: null, persona_id: null })
    : original;
  const answers = revisions.map((r) => ({ name: alias.get(r.actorId) ?? "R?", ...fromPiiPayload(r.payload) }));
  const tags = { ...rowTags(fields, item, organizer), ...agreedTags(fields, final, answers) };
  return JSON.stringify({
    ...item.content,
    ...readableTags(fields, tags),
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
