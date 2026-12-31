import { forBrowser, plant } from "@sorot/quality";
import {
  createId,
  deriveItemStatus,
  latestSubmitted,
  type Actor,
  type AnnotationRevision,
  type Decision,
  type Item,
  type Project
} from "@sorot/core";
import type { Context, Hono } from "hono";
import type { DbPort } from "./db/port.js";
import { importPii, type PiiImportSplit } from "./verify/import.js";

const PAGE = 50;
const BATCH = 20;
const HOLD_MS = 4 * 60 * 60 * 1000;
const JOB_PAGE = 200;

type Guard =
  | { ok: true; actor: Actor | null }
  | { ok: false; response: Response };

interface Deps {
  db: DbPort;
  guard: (c: Context, action: "annotation.read_own" | "annotation.submit" | "item.upload" | "project.manage" | "label.manage_project", projectId: string) => Promise<Guard>;
  signedInManager: (c: Context) => Promise<Guard>;
  addMember: (projectId: string, actor: Actor) => Promise<void>;
}

const parse = <T>(row: { data_json: string }) => JSON.parse(row.data_json) as T;

async function projectOf(db: DbPort, projectId: string): Promise<Project | null> {
  const row = await db.get<{ data_json: string }>("SELECT data_json FROM projects WHERE id = ?", [projectId]);
  return row ? parse<Project>(row) : null;
}

function rowState(revisions: AnnotationRevision[], decisions: Decision[], perItem: number) {
  const submitted = latestSubmitted(revisions);
  const status = deriveItemStatus(revisions, decisions, { minAnnotatorsForAutoApprove: perItem });
  const flagged = submitted.some((r) => r.flags.length > 0);
  if (status === "approved") return "done";
  if (status === "assigned" || status === "in_progress") return "open";
  if (status === "tie_break" || flagged || submitted.length >= perItem) return "decision";
  return "partial";
}

/** Pages, queues, gold rows, browser PII import, and chunked jobs for general projects. */
export function registerScaleRoutes(app: Hono, { db, guard, signedInManager, addMember }: Deps): void {
  app.get("/api/store/projects/:id/item-page", async (c) => {
    const projectId = c.req.param("id");
    const g = await guard(c, "annotation.read_own", projectId);
    if (!g.ok) return g.response;
    const project = await projectOf(db, projectId);
    if (!project) return c.json({ error: "not_found" }, 404);
    const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? PAGE) || PAGE));
    const after = Number(c.req.query("after") ?? 0);
    const q = (c.req.query("q") ?? "").trim().toLowerCase();
    const state = c.req.query("state") ?? "";
    const manager = !g.actor || g.actor.role === "admin" || g.actor.role === "organizer" || g.actor.role === "reviewer";
    const params: Array<string | number> = [projectId];
    let where = "i.project_id = ?";
    if (!manager && g.actor) {
      where += " AND EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.annotator_id = ?)";
      params.push(g.actor.id);
    }
    if (q) {
      where += " AND i.search_text LIKE ?";
      params.push(`%${q}%`);
    }
    const offset = Number.isSafeInteger(after) && after > 0 ? after : 0;
    const rows = await db.all<{ id: string; position: number | null; data_json: string }>(
      `SELECT i.id, i.position, i.data_json FROM items i WHERE ${where} ORDER BY COALESCE(i.position, 0), i.id LIMIT ? OFFSET ?`,
      [...params, limit + 1, offset]
    );
    const page = rows.slice(0, limit);
    const ids = page.map((r) => r.id);
    const revisions = ids.length
      ? (await db.all<{ data_json: string }>(
          `SELECT data_json FROM annotation_revisions WHERE item_id IN (${ids.map(() => "?").join(",")}) ORDER BY created_at`,
          ids
        )).map((r) => parse<AnnotationRevision>(r))
      : [];
    const decisions = ids.length
      ? (await db.all<{ data_json: string }>(
          `SELECT data_json FROM decisions WHERE item_id IN (${ids.map(() => "?").join(",")}) ORDER BY created_at`,
          ids
        )).map((r) => parse<Decision>(r))
      : [];
    const visibleRevisions =
      g.actor?.role === "annotator" ? revisions.filter((r) => r.actorId === g.actor!.id) : revisions;
    let items = page.map((r) => parse<Item>(r));
    if (state) {
      items = items.filter((item) => {
        const mine = revisions.filter((r) => r.itemId === item.id);
        const decided = decisions.filter((d) => d.itemId === item.id);
        return rowState(mine, decided, project.annotatorsPerItem) === state;
      });
    }
    const totalRow = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM items i WHERE ${where}`, params);
    const last = page.at(-1);
    return c.json({
      items,
      revisions: visibleRevisions.filter((r) => items.some((item) => item.id === r.itemId)),
      decisions: decisions.filter((d) => items.some((item) => item.id === d.itemId)),
      next: rows.length > limit ? offset + limit : null,
      total: Number(totalRow?.n ?? 0)
    });
  });

  app.get("/api/projects/:id/overview", async (c) => {
    const projectId = c.req.param("id");
    const g = await guard(c, "annotation.read_own", projectId);
    if (!g.ok) return g.response;
    const project = await projectOf(db, projectId);
    if (!project) return c.json({ error: "not_found" }, 404);
    const items = (await db.all<{ data_json: string }>("SELECT data_json FROM items WHERE project_id = ?", [projectId])).map((r) => parse<Item>(r));
    const revisions = (await db.all<{ data_json: string }>("SELECT data_json FROM annotation_revisions WHERE project_id = ?", [projectId])).map((r) =>
      parse<AnnotationRevision>(r)
    );
    const decisions = (await db.all<{ data_json: string }>("SELECT data_json FROM decisions WHERE project_id = ?", [projectId])).map((r) =>
      parse<Decision>(r)
    );
    const counts = { open: 0, partial: 0, decision: 0, done: 0 };
    for (const item of items) {
      const state = rowState(
        revisions.filter((r) => r.itemId === item.id),
        decisions.filter((d) => d.itemId === item.id),
        project.annotatorsPerItem
      );
      counts[state as keyof typeof counts] += 1;
    }
    const manager = !g.actor || g.actor.role === "admin" || g.actor.role === "organizer";
    return c.json({
      total: items.length,
      ...counts,
      answered: items.length - counts.open,
      revisions: manager ? revisions : revisions.filter((r) => r.actorId === g.actor?.id),
      decisions: manager ? decisions : []
    });
  });

  app.post("/api/projects/:id/label-next", async (c) => {
    const projectId = c.req.param("id");
    const g = await guard(c, "annotation.submit", projectId);
    if (!g.ok) return g.response;
    if (!g.actor) return c.json({ error: "sign_in_required" }, 401);
    const project = await projectOf(db, projectId);
    if (!project || project.workflow === "pii_verify") return c.json({ error: "not_found" }, 404);
    const me = g.actor.id;
    const body = (await c.req.json().catch(() => ({}))) as { claim?: boolean };
    const cutoff = new Date(Date.now() - HOLD_MS).toISOString();
    await db.run(
      `DELETE FROM assignments WHERE project_id = ? AND annotator_id = ? AND data_json LIKE ?
         AND NOT EXISTS (
           SELECT 1 FROM annotation_revisions r
           WHERE r.item_id = assignments.item_id AND r.actor_id = assignments.annotator_id AND r.submitted = 1
         )`,
      [projectId, me, `%"createdAt":"%`]
    );
    // Drop holds older than four hours that were never submitted. The timestamp lives in data_json.
    const heldRows = await db.all<{ id: string; item_id: string; data_json: string }>(
      "SELECT id, item_id, data_json FROM assignments WHERE project_id = ? AND annotator_id = ?",
      [projectId, me]
    );
    for (const row of heldRows) {
      const created = parse<{ createdAt?: string }>(row).createdAt ?? "";
      if (created && created < cutoff) {
        const submitted = await db.get(
          "SELECT id FROM annotation_revisions WHERE item_id = ? AND actor_id = ? AND submitted = 1",
          [row.item_id, me]
        );
        if (!submitted) await db.run("DELETE FROM assignments WHERE id = ?", [row.id]);
      }
    }

    const held = await db.all<{ data_json: string }>(
      `SELECT i.data_json FROM assignments a JOIN items i ON i.id = a.item_id
       WHERE a.project_id = ? AND a.annotator_id = ?
         AND NOT EXISTS (
           SELECT 1 FROM annotation_revisions r
           WHERE r.item_id = i.id AND r.actor_id = ? AND r.submitted = 1
         )
       ORDER BY COALESCE(i.position, 0), i.id LIMIT ?`,
      [projectId, me, me, BATCH]
    );
    let items = held.map((r) => parse<Item>(r));
    if (items.length === 0 && body.claim !== false) {
      const free = await db.all<{ id: string }>(
        `SELECT i.id FROM items i WHERE i.project_id = ?
           AND (SELECT COUNT(*) FROM assignments a WHERE a.item_id = i.id) < ?
           AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.annotator_id = ?)
           AND NOT EXISTS (SELECT 1 FROM gold_keys g WHERE g.item_id = i.id)
           AND NOT EXISTS (
             SELECT 1 FROM annotation_revisions r WHERE r.item_id = i.id AND r.actor_id = ? AND r.submitted = 1
           )
         ORDER BY COALESCE(i.position, 0), i.id LIMIT ?`,
        [projectId, project.annotatorsPerItem, me, me, BATCH]
      );
      const gold = await db.all<{ item_id: string; created_by: string }>(
        "SELECT item_id, created_by FROM gold_keys WHERE project_id = ?",
        [projectId]
      );
      const seen = (
        await db.all<{ item_id: string }>(
          "SELECT item_id FROM annotation_revisions WHERE project_id = ? AND actor_id = ? AND submitted = 1",
          [projectId, me]
        )
      ).map((r) => r.item_id);
      const planted = plant(
        free.map((r) => r.id),
        gold.map((g) => ({ id: g.item_id, by: g.created_by })),
        { every: 10, user: me, project: projectId, seen }
      );
      const order = forBrowser(planted).map((entry) => entry.id);
      const now = new Date().toISOString();
      for (const itemId of order) {
        const assignmentId = createId();
        await db.run(
          "INSERT INTO assignments (id, project_id, item_id, annotator_id, data_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT (item_id, annotator_id) DO NOTHING",
          [assignmentId, projectId, itemId, me, JSON.stringify({ id: assignmentId, projectId, itemId, annotatorId: me, createdAt: now })]
        );
      }
      if (order.length > 0) {
        const loaded = await db.all<{ data_json: string }>(
          `SELECT data_json FROM items WHERE id IN (${order.map(() => "?").join(",")})`,
          order
        );
        const byId = new Map(loaded.map((r) => [parse<Item>(r).id, parse<Item>(r)]));
        items = order.map((id) => byId.get(id)).filter((item): item is Item => !!item);
      }
    }
    const ids = items.map((i) => i.id);
    const revisions = ids.length
      ? (
          await db.all<{ data_json: string }>(
            `SELECT data_json FROM annotation_revisions WHERE actor_id = ? AND item_id IN (${ids.map(() => "?").join(",")})`,
            [me, ...ids]
          )
        ).map((r) => parse<AnnotationRevision>(r))
      : [];
    return c.json({ items, revisions, batch: items.length });
  });

  app.post("/api/projects/:id/gold", async (c) => {
    const projectId = c.req.param("id");
    const g = await guard(c, "label.manage_project", projectId);
    if (!g.ok) return g.response;
    if (!g.actor) return c.json({ error: "sign_in_required" }, 401);
    const body = (await c.req.json()) as { itemId?: string; answer?: unknown };
    if (!body.itemId) return c.json({ error: "invalid_request" }, 400);
    const item = await db.get("SELECT id FROM items WHERE id = ? AND project_id = ?", [body.itemId, projectId]);
    if (!item) return c.json({ error: "not_found" }, 404);
    await db.run(
      `INSERT INTO gold_keys (project_id, item_id, created_by, data_json) VALUES (?, ?, ?, ?)
       ON CONFLICT (project_id, item_id) DO UPDATE SET created_by = excluded.created_by, data_json = excluded.data_json`,
      [projectId, body.itemId, g.actor.id, JSON.stringify({ answer: body.answer ?? null })]
    );
    return c.json({ ok: true });
  });

  app.post("/api/verify/import", async (c) => {
    const g = await signedInManager(c);
    if (!g.ok) return g.response;
    const actor = g.actor;
    const body = (await c.req.json()) as {
      projectName?: string;
      dataset?: string;
      revision?: string;
      overlap?: number;
      splits?: PiiImportSplit[];
    };
    if (!body.projectName || !body.dataset || !body.revision || !Array.isArray(body.splits)) {
      return c.json({ error: "invalid_request" }, 400);
    }
    try {
      const result = await importPii(db, body.splits, {
        projectName: body.projectName,
        dataset: body.dataset,
        revision: body.revision,
        overlap: body.overlap ?? 0.1
      });
      if (actor) await addMember(result.projectId, actor);
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "import_failed" }, 400);
    }
  });

  app.post("/api/projects/:id/jobs", async (c) => {
    const projectId = c.req.param("id");
    const g = await guard(c, "annotation.read_own", projectId);
    if (!g.ok) return g.response;
    const body = (await c.req.json()) as { kind?: string };
    if (body.kind !== "export" && body.kind !== "bundle") return c.json({ error: "invalid_request" }, 400);
    const total = Number((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE project_id = ?", [projectId]))?.n ?? 0);
    const id = createId();
    const now = new Date().toISOString();
    await db.run(
      "INSERT INTO jobs (id, project_id, kind, status, cursor, total, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [id, projectId, body.kind, "running", 0, total, JSON.stringify({ items: [], revisions: [], decisions: [] }), now]
    );
    return c.json({ id, status: "running", cursor: 0, total });
  });

  app.post("/api/jobs/:id/step", async (c) => {
    const job = await db.get<{ id: string; project_id: string; kind: string; status: string; cursor: number; total: number; data_json: string }>(
      "SELECT * FROM jobs WHERE id = ?",
      [c.req.param("id")]
    );
    if (!job) {
      const g = await guard(c, "annotation.read_own", "missing");
      if (!g.ok) return g.response;
      return c.json({ error: "not_found" }, 404);
    }
    const g = await guard(c, "annotation.read_own", job.project_id);
    if (!g.ok) return g.response;
    if (job.status === "done") return c.json({ id: job.id, status: "done", cursor: job.cursor, total: job.total });
    const rows = await db.all<{ data_json: string }>(
      "SELECT data_json FROM items WHERE project_id = ? ORDER BY COALESCE(position, 0), id LIMIT ? OFFSET ?",
      [job.project_id, JOB_PAGE, job.cursor]
    );
    const items = rows.map((r) => parse<Item>(r));
    const ids = items.map((i) => i.id);
    const revisions = ids.length
      ? (await db.all<{ data_json: string }>(`SELECT data_json FROM annotation_revisions WHERE item_id IN (${ids.map(() => "?").join(",")})`, ids)).map(
          (r) => parse<AnnotationRevision>(r)
        )
      : [];
    const decisions = ids.length
      ? (await db.all<{ data_json: string }>(`SELECT data_json FROM decisions WHERE item_id IN (${ids.map(() => "?").join(",")})`, ids)).map((r) =>
          parse<Decision>(r)
        )
      : [];
    const saved = parse<{ items: Item[]; revisions: AnnotationRevision[]; decisions: Decision[] }>({ data_json: job.data_json });
    const next = {
      items: [...saved.items, ...items],
      revisions: [...saved.revisions, ...revisions],
      decisions: [...saved.decisions, ...decisions]
    };
    const cursor = job.cursor + items.length;
    const status = cursor >= job.total || items.length === 0 ? "done" : "running";
    await db.run("UPDATE jobs SET cursor = ?, status = ?, data_json = ? WHERE id = ?", [cursor, status, JSON.stringify(next), job.id]);
    return c.json({ id: job.id, status, cursor, total: job.total, chunk: items.length });
  });

  app.get("/api/jobs/:id", async (c) => {
    const job = await db.get<{ id: string; project_id: string; status: string; cursor: number; total: number; data_json: string }>(
      "SELECT * FROM jobs WHERE id = ?",
      [c.req.param("id")]
    );
    if (!job) {
      const g = await guard(c, "annotation.read_own", "missing");
      if (!g.ok) return g.response;
      return c.json({ error: "not_found" }, 404);
    }
    const g = await guard(c, "annotation.read_own", job.project_id);
    if (!g.ok) return g.response;
    return c.json({
      id: job.id,
      status: job.status,
      cursor: job.cursor,
      total: job.total,
      ...(job.status === "done" ? parse<object>({ data_json: job.data_json }) : {})
    });
  });
}
