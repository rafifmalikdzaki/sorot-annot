import { CommentKindSchema, UlidSchema, codePointLength, createId, type Comment, type CommentKind, type GuidelineVersion, type Item, type Project, type Thread } from "@sorot/core";
import type { AsyncTxQuery } from "../db/port.js";
import { memberNames } from "../members.js";
import { ApiError, parse, type Entered, type Row, type VerifyApi } from "./context.js";

const MAX_BODY = 4000;
const MAX_COMMENTS = 200;
const MAX_LISTED = 100;
const MAX_GUIDELINE = 100_000;

/** all: may read everyone. own: must answer the row first, so only their own comments. none: not their row. */
type Sight = "all" | "own" | "none";

const isId = (id: unknown): id is string => UlidSchema.safeParse(id).success;

function readBody(value: unknown): string {
  const body = String(value ?? "").trim().slice(0, MAX_BODY);
  if (!body) throw new ApiError(400, "empty_comment");
  return body;
}

/** Comment threads on rows. The same blind rule as answers applies: nobody reads others before answering. */
export function registerThreadRoutes({ db, route, audit, canManage, stillBlind }: VerifyApi): void {
  async function sightOf(ctx: Entered, itemIds: string[]): Promise<Map<string, Sight>> {
    const ids = [...new Set(itemIds)];
    if (ids.length === 0) return new Map();
    if (canManage(ctx)) {
      const blind = await stillBlind(ctx, ids);
      return new Map(ids.map((id) => [id, blind.has(id) ? "own" : "all"]));
    }
    const marks = ids.map(() => "?").join(", ");
    const answered = await db.all<{ item_id: string }>(
      `SELECT DISTINCT item_id FROM annotation_revisions WHERE actor_id = ? AND submitted = 1 AND item_id IN (${marks})`,
      [ctx.actor.id, ...ids]
    );
    const held = await db.all<{ item_id: string }>(
      `SELECT item_id FROM assignments WHERE annotator_id = ? AND item_id IN (${marks})`,
      [ctx.actor.id, ...ids]
    );
    const sight = new Map<string, Sight>(ids.map((id) => [id, "none"]));
    for (const r of held) sight.set(r.item_id, "own");
    for (const r of answered) sight.set(r.item_id, "all");
    return sight;
  }

  /** What this person may read of a thread, or null when that is nothing. */
  function readable(ctx: Entered, thread: Thread, sight: Sight): Thread | null {
    if (sight === "all") return thread;
    if (sight === "none") return null;
    const mine = thread.comments.filter((m) => m.authorId === ctx.actor.id);
    return mine.length > 0 ? { ...thread, comments: mine, doneAt: null, rule: null } : null;
  }

  /** Organizers see names. Everyone else sees "organizer" or a number, so nobody learns who checked a row. */
  /** `known` is everything this person may read on the same rows, so a number means the same reviewer in every list. */
  async function present(ctx: Entered, threads: Thread[], known: Thread[] = threads) {
    const manager = canManage(ctx);
    const names = manager ? await memberNames(db) : null;
    const roles = new Map((await db.all<{ id: string; role: string }>("SELECT id, role FROM users")).map((u) => [u.id, u.role]));
    const numbers = new Map<string, string[]>();
    for (const m of known.flatMap((th) => th.comments.map((c) => ({ ...c, itemId: th.itemId }))).sort((a, b) => {
      const left = `${a.createdAt} ${a.id}`;
      const right = `${b.createdAt} ${b.id}`;
      return left < right ? -1 : left > right ? 1 : 0;
    })) {
      const authors = numbers.get(m.itemId) ?? [];
      if (!authors.includes(m.authorId)) authors.push(m.authorId);
      numbers.set(m.itemId, authors);
    }
    return threads.map((th) => ({
      id: th.id,
      itemId: th.itemId,
      segment: th.segment,
      done: Boolean(th.doneAt),
      rule: manager ? (th.rule ? (th.rule.version ? "published" : "draft") : null) : null,
      canFinish: manager || th.comments[0]?.authorId === ctx.actor.id,
      comments: th.comments.map((m) => {
        const role = roles.get(m.authorId);
        return {
          id: m.id,
          kind: m.kind,
          body: m.body,
          at: m.createdAt,
          mine: m.authorId === ctx.actor.id,
          who: names?.get(m.authorId) ?? null,
          by: role === "admin" || role === "organizer" ? "organizer" : "reviewer",
          number: numbers.get(th.itemId)!.indexOf(m.authorId) + 1
        };
      })
    }));
  }

  function* findThread(q: AsyncTxQuery, ctx: Entered, id: string): Generator<Promise<unknown>, Thread, unknown> {
    const row = (yield q.get<Row>("SELECT data_json FROM threads WHERE id = ? AND project_id = ?", [id, ctx.projectId])) as Row | undefined;
    if (!row) throw new ApiError(404, "not_found");
    return parse<Thread>(row);
  }
  const save = (q: AsyncTxQuery, th: Thread) => q.run("UPDATE threads SET data_json = ? WHERE id = ?", [JSON.stringify(th), th.id]);

  /** The thread, only if this person may read it. */
  async function openThread(ctx: Entered, id: string): Promise<Thread> {
    const row = await db.get<Row>("SELECT data_json FROM threads WHERE id = ? AND project_id = ?", [id, ctx.projectId]);
    const thread = row ? parse<Thread>(row) : null;
    const seen = thread && readable(ctx, thread, (await sightOf(ctx, [thread.itemId])).get(thread.itemId)!);
    if (!seen) throw new ApiError(404, "not_found");
    return seen;
  }

  route("get", "/items/:iid/threads", "comment.create", async (c, ctx) => {
    const itemId = c.req.param("iid") ?? "";
    const sight = (await sightOf(ctx, [itemId])).get(itemId)!;
    if (sight === "none") throw new ApiError(404, "not_found");
    const rows = await db.all<Row>("SELECT data_json FROM threads WHERE project_id = ? AND item_id = ? ORDER BY id", [ctx.projectId, itemId]);
    const threads = rows.map((r) => readable(ctx, parse<Thread>(r), sight)).filter((th) => th !== null);
    return c.json({ blind: sight === "own", threads: await present(ctx, threads) });
  });

  /** Every thread I may read, newest activity first. */
  route("get", "/threads", "comment.create", async (c, ctx) => {
    const show = c.req.query("show") ?? "open";
    const all = (await db.all<Row>("SELECT data_json FROM threads WHERE project_id = ?", [ctx.projectId])).map((r) => parse<Thread>(r));
    const sight = await sightOf(ctx, all.map((th) => th.itemId));
    const seen = all.map((th) => readable(ctx, th, sight.get(th.itemId)!)).filter((th) => th !== null);
    const last = (th: Thread) => th.comments.at(-1)?.createdAt ?? th.createdAt;
    const listed = seen
      .filter((th) => show === "all" || Boolean(th.doneAt) === (show === "done"))
      .sort((a, b) => (last(a) < last(b) ? 1 : -1))
      .slice(0, MAX_LISTED);
    const itemIds = [...new Set(listed.map((th) => th.itemId))];
    const items = itemIds.length
      ? await db.all<Row>(`SELECT data_json FROM items WHERE id IN (${itemIds.map(() => "?").join(", ")})`, itemIds)
      : [];
    const text = new Map(items.map((r) => parse<Item>(r)).map((i) => [i.id, String(i.content.text ?? "")]));
    return c.json({
      open: seen.filter((th) => !th.doneAt).length,
      threads: (await present(ctx, listed, seen)).map((th) => ({ ...th, text: text.get(th.itemId) ?? "" }))
    });
  });

  route("post", "/items/:iid/threads", "comment.create", async (c, ctx) => {
    const itemId = c.req.param("iid") ?? "";
    const input = (await c.req.json()) as { id?: string; commentId?: string; kind?: string; body?: string; segment?: Thread["segment"] };
    const kind = CommentKindSchema.safeParse(input.kind);
    if (!isId(input.id) || !isId(input.commentId) || !kind.success) throw new ApiError(400, "invalid_request");
    const body = readBody(input.body);
    if ((await sightOf(ctx, [itemId])).get(itemId) === "none") throw new ApiError(404, "not_found");
    const row = await db.get<Row>("SELECT data_json FROM items WHERE id = ? AND project_id = ?", [itemId, ctx.projectId]);
    if (!row) throw new ApiError(404, "not_found");
    let segment: Thread["segment"] = null;
    if (input.segment) {
      const { start, end } = input.segment;
      const length = codePointLength(String(parse<Item>(row).content.text ?? ""));
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end <= start || end > length) throw new ApiError(400, "bad_range");
      segment = { start, end };
    }
    const at = new Date().toISOString();
    const thread: Thread = {
      id: input.id, projectId: ctx.projectId, itemId, segment, createdAt: at,
      comments: [{ id: input.commentId, threadId: input.id, authorId: ctx.actor.id, kind: kind.data, body, createdAt: at }]
    };
    await db.tx(function* (q) {
      // A retried request finds its own thread and stops there.
      if ((yield q.get("SELECT id FROM threads WHERE id = ?", [thread.id])) as unknown) return;
      yield q.run("INSERT INTO threads (id, project_id, item_id, data_json) VALUES (?, ?, ?, ?)", [thread.id, ctx.projectId, itemId, JSON.stringify(thread)]);
      yield* audit(q, ctx, "comment.added", itemId);
    });
    return c.json({ ok: true });
  });

  route("post", "/threads/:tid/comments", "comment.create", async (c, ctx) => {
    const input = (await c.req.json()) as { id?: string; body?: string };
    if (!isId(input.id)) throw new ApiError(400, "invalid_request");
    const { id } = input;
    const body = readBody(input.body);
    const seen = await openThread(ctx, c.req.param("tid") ?? "");
    await db.tx(function* (q) {
      const thread = yield* findThread(q, ctx, seen.id);
      if (thread.comments.some((m) => m.id === id)) return;
      if (thread.comments.length >= MAX_COMMENTS) throw new ApiError(400, "too_many");
      const reply: Comment = { id, threadId: thread.id, authorId: ctx.actor.id, kind: thread.comments[0]!.kind as CommentKind, body, createdAt: new Date().toISOString() };
      // A reply opens a finished thread again, so it is not missed.
      yield save(q, { ...thread, comments: [...thread.comments, reply], doneAt: null });
      yield* audit(q, ctx, "comment.added", thread.itemId);
    });
    return c.json({ ok: true });
  });

  route("post", "/threads/:tid/done", "comment.create", async (c, ctx) => {
    const { done } = (await c.req.json()) as { done?: boolean };
    const seen = await openThread(ctx, c.req.param("tid") ?? "");
    await db.tx(function* (q) {
      const thread = yield* findThread(q, ctx, seen.id);
      if (!canManage(ctx) && thread.comments[0]?.authorId !== ctx.actor.id) throw new ApiError(403, "not_yours");
      yield save(q, { ...thread, doneAt: done ? new Date().toISOString() : null });
    });
    return c.json({ ok: true });
  });

  /** Puts a thread on the list for the next guideline, or takes it off. Nothing changes for reviewers yet. */
  route("post", "/threads/:tid/rule", "guideline.manage", async (c, ctx) => {
    const { rule } = (await c.req.json()) as { rule?: boolean };
    const seen = await openThread(ctx, c.req.param("tid") ?? "");
    await db.tx(function* (q) {
      const thread = yield* findThread(q, ctx, seen.id);
      if (thread.rule?.version) throw new ApiError(409, "already_published");
      yield save(q, { ...thread, rule: rule ? { version: null } : null });
    });
    return c.json({ ok: true });
  });

  route("get", "/guideline-draft", "guideline.manage", async (c, ctx) => {
    const all = (await db.all<Row>("SELECT data_json FROM threads WHERE project_id = ? ORDER BY id", [ctx.projectId])).map((r) => parse<Thread>(r));
    const picked = all.filter((th) => th.rule && !th.rule.version);
    const sight = await sightOf(ctx, picked.map((th) => th.itemId));
    return c.json({ rules: picked.filter((th) => sight.get(th.itemId) === "all").map((th) => ({ id: th.id, text: th.comments[0]!.body })) });
  });

  /** Publishes a new guideline version: the current text with these rules added at the end. */
  route("post", "/guideline", "guideline.manage", async (c, ctx) => {
    const input = (await c.req.json()) as { rules?: Array<{ id?: string; text?: string }>; version?: number };
    const rules = (input.rules ?? []).map((r) => ({ id: String(r.id ?? ""), text: String(r.text ?? "").trim().replace(/\s*\n\s*/g, " ").slice(0, MAX_BODY) }));
    if (rules.length === 0 || rules.some((r) => !r.text)) throw new ApiError(400, "empty_comment");
    const published = await db.tx(function* (q) {
      const row = (yield q.get<Row>("SELECT data_json FROM guideline_versions WHERE project_id = ? ORDER BY version DESC LIMIT 1", [ctx.projectId])) as Row | undefined;
      const current = row ? parse<GuidelineVersion>(row) : null;
      if ((current?.version ?? 0) !== input.version) throw new ApiError(409, "changed_elsewhere");
      const markdown = `${current?.markdown.trimEnd() ?? ""}\n\n${rules.map((r) => `- ${r.text}`).join("\n")}\n`.trimStart();
      if (markdown.length > MAX_GUIDELINE) throw new ApiError(400, "invalid_request");
      const next: GuidelineVersion = { id: createId(), projectId: ctx.projectId, version: (current?.version ?? 0) + 1, markdown, createdAt: new Date().toISOString() };
      yield q.run("INSERT INTO guideline_versions (id, project_id, version, data_json) VALUES (?, ?, ?, ?)", [next.id, ctx.projectId, next.version, JSON.stringify(next)]);
      const project = parse<Project>((yield q.get<Row>("SELECT data_json FROM projects WHERE id = ?", [ctx.projectId])) as Row);
      yield q.run("UPDATE projects SET data_json = ? WHERE id = ?", [JSON.stringify({ ...project, activeGuidelineVersion: next.version }), ctx.projectId]);
      for (const r of rules) {
        const thread = yield* findThread(q, ctx, r.id);
        yield save(q, { ...thread, rule: { version: next.version }, doneAt: next.createdAt });
      }
      yield* audit(q, ctx, "guideline.published", null);
      return next;
    });
    return c.json({ guideline: published });
  });
}
