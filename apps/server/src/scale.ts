import { forBrowser, plant } from "@sorot/quality";
import {
  createId,
  UlidSchema,
  type Actor,
  type AnnotationRevision,
  type Decision,
  type Item,
  type Project
} from "@sorot/core";
import type { Context, Hono } from "hono";
import type { DbPort } from "./db/port.js";
import type { FileStorePort } from "./files/port.js";
import { importPii, preparePiiRows, type PiiImportSplit } from "./verify/import.js";
import { ensureRowStates } from "./row-state.js";
import {
  COPY_MAX_BYTES,
  COPY_MAX_ROWS,
  datasetKey,
  itemFromRow,
  materializeRow,
  pageFromSource,
  probeParquet,
  readParquetRows,
  readSourceRows,
  rewriteOversizedGroups,
  saveSource,
  saveSourceFiles,
  sourceOf,
  type ColumnMap,
  type StoredSource
} from "./datasets.js";
import { buildProjectExport } from "./export-job.js";

const PAGE = 50;
const BATCH = 20;
const HOLD_MS = 4 * 60 * 60 * 1000;
const JOB_PAGE = 200;

type Guard =
  | { ok: true; actor: Actor | null }
  | { ok: false; response: Response };

interface Deps {
  db: DbPort;
  guard: (c: Context, action: "annotation.read_own" | "annotation.submit" | "item.upload" | "project.manage" | "label.manage_project" | "project.export", projectId: string) => Promise<Guard>;
  signedInManager: (c: Context) => Promise<Guard>;
  addMember: (projectId: string, actor: Actor) => Promise<void>;
  files?: FileStorePort;
}

const parse = <T>(row: { data_json: string }) => JSON.parse(row.data_json) as T;
const UPLOAD_MAX = 512 * 1024 * 1024;
const SOURCE_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

function jobAction(kind: string): "project.export" | "item.upload" | null {
  if (kind === "export" || kind === "bundle") return "project.export";
  if (kind === "search" || kind === "pii-import") return "item.upload";
  return null;
}

function hfHostAllowed(url: URL): boolean {
  if (url.protocol !== "https:") return false;
  const host = url.hostname.toLowerCase();
  return host === "huggingface.co" || host.endsWith(".huggingface.co") || host === "hf.co" || host.endsWith(".hf.co");
}

async function fetchHf(url: string, token?: string): Promise<Response> {
  let current = url;
  for (let hop = 0; hop < 5; hop += 1) {
    const parsed = new URL(current);
    if (!hfHostAllowed(parsed)) throw new Error("huggingface_host");
    const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
    const res = await fetch(current, { redirect: "manual", ...(headers ? { headers } : {}) });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) throw new Error("huggingface_unavailable");
      current = new URL(location, current).toString();
      continue;
    }
    return res;
  }
  throw new Error("huggingface_redirect");
}

function safeSourceId(value: string | undefined): string | null {
  if (!value) return null;
  if (/[\\/\0]|\.\./.test(value) || !SOURCE_ID.test(value) || !UlidSchema.safeParse(value).success) return null;
  return value;
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

function piiParquetRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((row) => ({
    ...row,
    entities: parseMaybeJson(row.entities),
    hard_negatives: parseMaybeJson(row.hard_negatives)
  }));
}

async function readAllParquet(files: FileStorePort, key: string, size: number, rowCount: number) {
  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; offset < rowCount; offset += 400) {
    const chunk = await readParquetRows(files, key, size, offset, 400);
    if (chunk.length === 0) break;
    rows.push(...piiParquetRows(chunk));
  }
  return rows;
}

async function* bodyChunks(body: ReadableStream<Uint8Array> | null, fallback: Uint8Array): AsyncIterable<Uint8Array> {
  if (!body) {
    yield fallback;
    return;
  }
  const reader = body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) yield value;
  }
}

async function projectOf(db: DbPort, projectId: string): Promise<Project | null> {
  const row = await db.get<{ data_json: string }>("SELECT data_json FROM projects WHERE id = ?", [projectId]);
  return row ? parse<Project>(row) : null;
}

/** Pages, queues, gold rows, browser PII import, and chunked jobs for general projects. */
export function registerScaleRoutes(app: Hono, { db, guard, signedInManager, addMember, files }: Deps): void {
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
    const label = c.req.query("label") ?? "";
    const tag = c.req.query("tag") ?? "";
    const split = c.req.query("split") ?? "";
    const manager = !g.actor || g.actor.role === "admin" || g.actor.role === "organizer";
    const source = await sourceOf(db, projectId);
    if (source && files && manager && !q && !state && !label && !tag && !split) {
      const limit = Math.min(100, Math.max(1, Number(c.req.query("limit") ?? PAGE) || PAGE));
      const after = Number(c.req.query("after") ?? 0);
      const offset = Number.isSafeInteger(after) && after > 0 ? after : 0;
      const page = await pageFromSource(db, files, projectId, source, offset, limit);
      const ids = page.items.map((item) => item.id);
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
      return c.json({
        items: page.items,
        positions: page.positions,
        revisions,
        decisions,
        next: offset + page.items.length < page.total ? offset + page.items.length : null,
        total: page.total,
        searchReady: source.searchReady
      });
    }
    if (source && q && files && source.searchReady) {
      if (!manager) return c.json({ error: "forbidden" }, 403);
      const offset = Number.isSafeInteger(Number(c.req.query("after") ?? 0)) ? Math.max(0, Number(c.req.query("after") ?? 0)) : 0;
      const hits = await db.all<{ row_index: number }>(
        "SELECT row_index FROM search_rows WHERE project_id = ? AND text LIKE ? ORDER BY row_index LIMIT ? OFFSET ?",
        [projectId, `%${q}%`, limit, offset]
      );
      const total = Number(
        (await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM search_rows WHERE project_id = ? AND text LIKE ?", [projectId, `%${q}%`]))?.n ?? 0
      );
      const slice = hits.map((row) => Number(row.row_index));
      const items: Item[] = [];
      for (const rowIndex of slice) {
        const rows = await readSourceRows(db, files, source, rowIndex, 1);
        if (rows[0]) items.push(itemFromRow(projectId, source, rowIndex, rows[0]));
      }
      return c.json({
        items,
        positions: slice,
        revisions: [],
        decisions: [],
        next: offset + slice.length < total ? offset + slice.length : null,
        total,
        searchReady: true
      });
    }
    if (source && q && !source.searchReady) {
      return c.json({ items: [], revisions: [], decisions: [], next: null, total: 0, searchReady: false });
    }
    await ensureRowStates(db, projectId);
    const params: Array<string | number> = [projectId];
    let where = "i.project_id = ?";
    if (!manager && g.actor) {
      if (g.actor.role === "reviewer") {
        where += ` AND (
          EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.annotator_id = ?)
          OR EXISTS (SELECT 1 FROM annotation_revisions r WHERE r.item_id = i.id AND r.submitted = 1)
        )`;
        params.push(g.actor.id);
      } else {
        where += " AND EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.annotator_id = ?)";
        params.push(g.actor.id);
      }
    }
    if (q) {
      where += " AND i.search_text LIKE ?";
      params.push(`%${q}%`);
    }
    if (state === "decision" && g.actor?.role === "reviewer") {
      where += ` AND (
        i.row_state = ?
        OR (
          EXISTS (SELECT 1 FROM gold_keys g WHERE g.item_id = i.id)
          AND EXISTS (SELECT 1 FROM annotation_revisions r WHERE r.item_id = i.id AND r.submitted = 1)
        )
      )`;
      params.push(state);
    } else if (state) {
      where += " AND i.row_state = ?";
      params.push(state);
    }
    if (split) {
      where += " AND i.split = ?";
      params.push(split);
    }
    if (label) {
      where += " AND EXISTS (SELECT 1 FROM annotation_revisions r WHERE r.item_id = i.id AND r.submitted = 1 AND r.data_json LIKE ?)";
      params.push(`%"label":"${label}"%`);
    }
    if (tag) {
      const [name, value] = tag.split("|");
      where += ` AND (
        i.data_json LIKE ?
        OR EXISTS (SELECT 1 FROM sample_field_revisions s WHERE s.item_id = i.id AND s.data_json LIKE ?)
      )`;
      params.push(`%"${name ?? ""}":"${value ?? ""}"%`, `%"${value ?? ""}"%`);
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
    const items = page.map((r) => parse<Item>(r));
    const totalRow = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM items i WHERE ${where}`, params);
    const last = page.at(-1);
    return c.json({
      items,
      positions: page.map((r) => Number(r.position ?? 0)),
      revisions: visibleRevisions.filter((r) => items.some((item) => item.id === r.itemId)),
      decisions: decisions.filter((d) => items.some((item) => item.id === d.itemId)),
      next: rows.length > limit ? offset + limit : null,
      total: Number(totalRow?.n ?? 0)
    });
  });

  app.get("/api/projects/:id/gold-ids", async (c) => {
    const projectId = c.req.param("id");
    const g = await guard(c, "annotation.read_own", projectId);
    if (!g.ok) return g.response;
    if (g.actor?.role === "annotator") return c.json({ itemIds: [] });
    const rows = await db.all<{ item_id: string }>("SELECT item_id FROM gold_keys WHERE project_id = ?", [projectId]);
    return c.json({ itemIds: rows.map((row) => row.item_id) });
  });

  app.get("/api/projects/:id/gold-scores", async (c) => {
    const projectId = c.req.param("id");
    const g = await guard(c, "label.manage_project", projectId);
    if (!g.ok) return g.response;
    const rows = await db.all<{ actor_id: string; n: number; ok: number }>(
      "SELECT actor_id, COUNT(*) AS n, SUM(ok) AS ok FROM gold_results WHERE project_id = ? GROUP BY actor_id",
      [projectId]
    );
    return c.json({ people: rows.map((row) => ({ actorId: row.actor_id, n: Number(row.n), ok: Number(row.ok) })) });
  });

  app.post("/api/projects/:id/assign", async (c) => {
    const projectId = c.req.param("id");
    const g = await guard(c, "item.upload", projectId);
    if (!g.ok) return g.response;
    const body = (await c.req.json()) as { userId?: string; itemIds?: string[] };
    if (!body.userId || !Array.isArray(body.itemIds)) return c.json({ error: "invalid_request" }, 400);
    const now = new Date().toISOString();
    for (const itemId of body.itemIds) {
      const assignmentId = createId();
      await db.run(
        "INSERT INTO assignments (id, project_id, item_id, annotator_id, data_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT (item_id, annotator_id) DO NOTHING",
        [assignmentId, projectId, itemId, body.userId, JSON.stringify({ id: assignmentId, projectId, itemId, annotatorId: body.userId, createdAt: now })]
      );
    }
    return c.json({ ok: true, assigned: body.itemIds.length });
  });

  app.get("/api/catalog", async (c) => {
    const g = await signedInManager(c);
    if (!g.ok) return g.response;
    const sources = await db.all<{ data_json: string }>("SELECT data_json FROM dataset_sources ORDER BY created_at DESC");
    return c.json({ sources: sources.map((row) => {
      const source = parse<{ id: string; projectId: string; ref: string; rowCount: number; kind: string }>(row);
      return { id: source.id, projectId: source.projectId, ref: source.ref, rowCount: source.rowCount, kind: source.kind };
    }) });
  });

  app.get("/api/projects/:id/overview", async (c) => {
    const projectId = c.req.param("id");
    const g = await guard(c, "annotation.read_own", projectId);
    if (!g.ok) return g.response;
    const project = await projectOf(db, projectId);
    if (!project) return c.json({ error: "not_found" }, 404);
    await ensureRowStates(db, projectId);
    const grouped = await db.all<{ row_state: string | null; n: number }>(
      "SELECT row_state, COUNT(*) AS n FROM items WHERE project_id = ? GROUP BY row_state",
      [projectId]
    );
    const counts = { open: 0, partial: 0, decision: 0, done: 0 };
    let stored = 0;
    for (const row of grouped) {
      const n = Number(row.n);
      stored += n;
      const key = row.row_state === "partial" || row.row_state === "decision" || row.row_state === "done" ? row.row_state : "open";
      counts[key] += n;
    }
    const source = await sourceOf(db, projectId);
    const total = source ? source.rowCount : stored;
    if (source) counts.open += Math.max(0, source.rowCount - stored);
    const submitted = await db.all<{ data_json: string }>(
      "SELECT data_json FROM annotation_revisions WHERE project_id = ? AND submitted = 1",
      [projectId]
    );
    const labelCounts = new Map<string, number>();
    for (const row of submitted) {
      const payload = parse<{ payload?: Array<{ label?: string }> }>(row).payload ?? [];
      const label = payload.find((part) => part.label)?.label;
      if (label) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
    }
    const labels = [...labelCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([label, n]) => ({ label, n }));
    const people = await db.all<{ actor_id: string; n: number }>(
      "SELECT actor_id, COUNT(DISTINCT item_id) AS n FROM annotation_revisions WHERE project_id = ? AND submitted = 1 GROUP BY actor_id",
      [projectId]
    );
    const days = await db.all<{ day: string; n: number }>(
      `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS n FROM annotation_revisions
       WHERE project_id = ? AND submitted = 1 GROUP BY day ORDER BY day DESC LIMIT 14`,
      [projectId]
    );
    return c.json({
      total,
      ...counts,
      answered: total - counts.open,
      labels,
      people: people.map((row) => ({ actorId: row.actor_id, n: Number(row.n) })),
      days: days.map((row) => ({ day: row.day, n: Number(row.n) }))
    });
  });

  app.get("/api/projects/:id/submitted-ids", async (c) => {
    const projectId = c.req.param("id");
    const g = await guard(c, "annotation.read_own", projectId);
    if (!g.ok) return g.response;
    if (!g.actor) return c.json({ error: "sign_in_required" }, 401);
    const rows = await db.all<{ item_id: string }>(
      "SELECT DISTINCT item_id FROM annotation_revisions WHERE project_id = ? AND actor_id = ? AND submitted = 1",
      [projectId, g.actor.id]
    );
    return c.json({ itemIds: rows.map((r) => r.item_id) });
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
    const source = await sourceOf(db, projectId);
    if (items.length === 0 && body.claim !== false && source && files) {
      const taken = new Set(
        (
          await db.all<{ position: number }>(
            `SELECT i.position FROM items i WHERE i.project_id = ?
               AND (
                 (SELECT COUNT(*) FROM assignments a WHERE a.item_id = i.id) >= ?
                 OR EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.annotator_id = ?)
                 OR EXISTS (SELECT 1 FROM annotation_revisions r WHERE r.item_id = i.id AND r.actor_id = ? AND r.submitted = 1)
               )`,
            [projectId, project.annotatorsPerItem, me, me]
          )
        ).map((r) => Number(r.position))
      );
      const claimed: Item[] = [];
      const startAt = source.claimCursor ?? 0;
      let lastClaimed = startAt;
      for (let n = 0; n < source.rowCount && claimed.length < BATCH; n += 1) {
        const rowIndex = (startAt + n) % source.rowCount;
        if (taken.has(rowIndex)) continue;
        claimed.push(await materializeRow(db, files, projectId, source, rowIndex));
        lastClaimed = rowIndex + 1;
      }
      if (claimed.length > 0) {
        await db.run("UPDATE dataset_sources SET claim_cursor = ? WHERE id = ?", [lastClaimed, source.id]);
      }
      const now = new Date().toISOString();
      if (claimed.length > 0) {
        const params: string[] = [];
        for (const item of claimed) {
          const assignmentId = createId();
          params.push(assignmentId, projectId, item.id, me, JSON.stringify({ id: assignmentId, projectId, itemId: item.id, annotatorId: me, createdAt: now }));
        }
        await db.run(
          `INSERT INTO assignments (id, project_id, item_id, annotator_id, data_json) VALUES ${claimed.map(() => "(?, ?, ?, ?, ?)").join(", ")}
           ON CONFLICT (item_id, annotator_id) DO NOTHING`,
          params
        );
      }
      items = claimed;
    } else if (items.length === 0 && body.claim !== false) {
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
      if (order.length > 0) {
        const params: string[] = [];
        for (const itemId of order) {
          const assignmentId = createId();
          params.push(assignmentId, projectId, itemId, me, JSON.stringify({ id: assignmentId, projectId, itemId, annotatorId: me, createdAt: now }));
        }
        await db.run(
          `INSERT INTO assignments (id, project_id, item_id, annotator_id, data_json) VALUES ${order.map(() => "(?, ?, ?, ?, ?)").join(", ")}
           ON CONFLICT (item_id, annotator_id) DO NOTHING`,
          params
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
    const body = (await c.req.json()) as { kind?: string; format?: string; scope?: string; anonymize?: boolean; itemIds?: string[] };
    if (body.kind !== "export" && body.kind !== "bundle" && body.kind !== "search") return c.json({ error: "invalid_request" }, 400);
    const action = jobAction(body.kind);
    if (!action) return c.json({ error: "invalid_request" }, 400);
    const g = await guard(c, action, projectId);
    if (!g.ok) return g.response;
    const total = Number((await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE project_id = ?", [projectId]))?.n ?? 0);
    const id = createId();
    const now = new Date().toISOString();
    await db.run(
      "INSERT INTO jobs (id, project_id, kind, status, cursor, total, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [id, projectId, body.kind, "running", 0, total, JSON.stringify({ items: [], revisions: [], decisions: [], format: body.format ?? "jsonl", scope: body.scope ?? "annotations", anonymize: body.anonymize !== false, itemIds: Array.isArray(body.itemIds) ? body.itemIds : [] }), now]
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
    const action = jobAction(job.kind);
    if (!action) return c.json({ error: "invalid_request" }, 400);
    const g = await guard(c, action, job.project_id);
    if (!g.ok) return g.response;
    if (job.status === "done") return c.json({ id: job.id, status: "done", cursor: job.cursor, total: job.total });
    if (job.kind === "pii-import" && files) {
      const saved = parse<{
        trainKey: string;
        testKey: string;
        trainRows: number;
        testRows: number;
        trainSize?: number;
        testSize?: number;
        overlap: number;
        split: "test" | "train";
        doubleChecked?: string[];
      }>({
        data_json: job.data_json
      });
      const split = saved.split;
      const key = split === "test" ? saved.testKey : saved.trainKey;
      const size = split === "test" ? (saved.testSize ?? (await files.get(key))?.totalSize ?? 0) : (saved.trainSize ?? (await files.get(key))?.totalSize ?? 0);
      const offset = split === "test" ? job.cursor : job.cursor - saved.testRows;
      const rows = piiParquetRows(await readParquetRows(files, key, size, offset, 400));
      if (job.cursor === 0 && !(await sourceOf(db, job.project_id))) {
        const project = await projectOf(db, job.project_id);
        const sourceId = createId();
        await saveSourceFiles(
          db,
          {
            id: sourceId,
            projectId: job.project_id,
            kind: "local_file",
            ref: project?.description ?? "pii",
            revision: "1",
            config: null,
            split: null,
            columns: ["record_id", "text", "masked_text", "entities"],
            sampling: "head",
            seed: 1,
            license: null,
            createdAt: new Date().toISOString(),
            objectKey: saved.testKey,
            rowCount: saved.testRows + saved.trainRows,
            byteSize: (saved.testSize ?? 0) + (saved.trainSize ?? 0),
            columnsMap: { text: "text", externalId: "record_id" },
            searchReady: true,
            doubleChecked: saved.doubleChecked ?? [],
            testRows: saved.testRows
          },
          [
            { objectKey: saved.testKey, byteSize: saved.testSize ?? size, rowCount: saved.testRows, rowGroups: [] },
            { objectKey: saved.trainKey, byteSize: saved.trainSize ?? 0, rowCount: saved.trainRows, rowGroups: [] }
          ]
        );
      }
      let cursor = job.cursor + rows.length;
      let nextSplit = split;
      if (rows.length === 0 || (split === "test" && cursor >= saved.testRows)) {
        nextSplit = "train";
        if (split === "test") cursor = saved.testRows;
      }
      const status = cursor >= job.total ? "done" : "running";
      await db.run("UPDATE jobs SET cursor = ?, status = ?, data_json = ? WHERE id = ?", [
        cursor,
        status,
        JSON.stringify({ ...saved, split: nextSplit }),
        job.id
      ]);
      return c.json({ id: job.id, status, cursor, total: job.total, chunk: rows.length });
    }
    if (job.kind === "export") {
      if (!files) return c.json({ error: "files_not_configured" }, 503);
      const saved = parse<{ format?: string; scope?: string; anonymize?: boolean; itemIds?: string[]; key?: string; contentType?: string; filename?: string }>({
        data_json: job.data_json
      });
      const built = await buildProjectExport(db, job.project_id, saved);
      const key = saved.key ?? `d_${job.project_id}/export-${job.id}`;
      await files.put(key, built.bytes, built.contentType);
      await db.run("UPDATE jobs SET cursor = ?, total = ?, status = ?, data_json = ? WHERE id = ?", [
        job.total,
        job.total,
        "done",
        JSON.stringify({ ...saved, key, contentType: built.contentType, filename: built.filename }),
        job.id
      ]);
      return c.json({ id: job.id, status: "done", cursor: job.total, total: job.total, chunk: job.total });
    }
    if (job.kind === "search") {
      const source = await sourceOf(db, job.project_id);
      const lines: string[] = [];
      if (source && files) {
        const rows = await readSourceRows(db, files, source, job.cursor, JOB_PAGE);
        const params: Array<string | number> = [];
        for (const [i, row] of rows.entries()) {
          const text = String(row[source.columnsMap.text] ?? "").toLowerCase();
          lines.push(JSON.stringify({ row: job.cursor + i, text }));
          params.push(job.project_id, source.id, job.cursor + i, text);
        }
        if (rows.length > 0) {
          await db.run(
            `INSERT INTO search_rows (project_id, source_id, row_index, text) VALUES ${rows.map(() => "(?, ?, ?, ?)").join(", ")}
             ON CONFLICT (project_id, row_index) DO UPDATE SET text = excluded.text`,
            params
          );
        }
      } else {
        const rows = await db.all<{ data_json: string }>(
          "SELECT data_json FROM items WHERE project_id = ? ORDER BY COALESCE(position, 0), id LIMIT ? OFFSET ?",
          [job.project_id, JOB_PAGE, job.cursor]
        );
        for (const row of rows) lines.push(row.data_json);
      }
      const saved = parse<{ key?: string }>({ data_json: job.data_json });
      const key = saved.key ?? (source ? `d_${job.project_id}/search-${source.id}.ndjson` : `d_${job.project_id}/search-${job.id}.ndjson`);
      if (files && lines.length > 0) {
        const chunk = new TextEncoder().encode(`${job.cursor > 0 ? "\n" : ""}${lines.join("\n")}`);
        if (files.append) await files.append(key, chunk, "application/x-ndjson");
        else await files.put(key, chunk, "application/x-ndjson");
      }
      const cursor = job.cursor + lines.length;
      const total = source ? source.rowCount : job.total;
      const status = cursor >= total || lines.length === 0 ? "done" : "running";
      if (status === "done" && source) {
        await db.run("UPDATE dataset_sources SET data_json = ? WHERE id = ?", [JSON.stringify({ ...source, searchReady: true }), source.id]);
      }
      await db.run("UPDATE jobs SET cursor = ?, total = ?, status = ?, data_json = ? WHERE id = ?", [
        cursor,
        total,
        status,
        JSON.stringify({ key }),
        job.id
      ]);
      return c.json({ id: job.id, status, cursor, total, chunk: lines.length });
    }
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
    const job = await db.get<{ id: string; project_id: string; kind: string; status: string; cursor: number; total: number; data_json: string }>(
      "SELECT * FROM jobs WHERE id = ?",
      [c.req.param("id")]
    );
    if (!job) {
      const g = await guard(c, "annotation.read_own", "missing");
      if (!g.ok) return g.response;
      return c.json({ error: "not_found" }, 404);
    }
    const action = jobAction(job.kind);
    if (!action) return c.json({ error: "invalid_request" }, 400);
    const g = await guard(c, action, job.project_id);
    if (!g.ok) return g.response;
    const saved = parse<{ key?: string }>({ data_json: job.data_json });
    const download =
      job.status === "done" && saved.key && files
        ? files.kind === "disk"
          ? `/api/jobs/${job.id}/file`
          : await files.signedUrl(saved.key, 300)
        : null;
    return c.json({
      id: job.id,
      status: job.status,
      cursor: job.cursor,
      total: job.total,
      ...(download ? { download } : {})
    });
  });

  app.get("/api/jobs/:id/file", async (c) => {
    const job = await db.get<{ id: string; project_id: string; kind: string; status: string; data_json: string }>(
      "SELECT * FROM jobs WHERE id = ?",
      [c.req.param("id")]
    );
    if (!job) {
      const g = await guard(c, "project.export", "missing");
      if (!g.ok) return g.response;
      return c.json({ error: "not_found" }, 404);
    }
    const g = await guard(c, "project.export", job.project_id);
    if (!g.ok) return g.response;
    if (!files) return c.json({ error: "files_not_configured" }, 503);
    const saved = parse<{ key?: string; contentType?: string; filename?: string }>({ data_json: job.data_json });
    if (!saved.key) return c.json({ error: "not_found" }, 404);
    const found = await files.get(saved.key);
    if (!found) return c.json({ error: "not_found" }, 404);
    return new Response(found.data, {
      headers: {
        "content-type": saved.contentType || found.contentType || "application/x-ndjson",
        "content-disposition": `attachment; filename="${saved.filename ?? `${job.kind}-${job.id}.ndjson`}"`
      }
    });
  });

  app.post("/api/projects/:id/sources/upload", async (c) => {
    const projectId = c.req.param("id");
    const g = await guard(c, "item.upload", projectId);
    if (!g.ok) return g.response;
    if (!files) return c.json({ error: "files_not_configured" }, 503);
    const declared = Number(c.req.header("content-length") ?? 0);
    if (declared > UPLOAD_MAX) return c.json({ error: "too_large" }, 413);
    const sourceId = createId();
    const key = datasetKey(projectId, sourceId);
    let byteSize = 0;
    if (files.putStream && c.req.raw.body) {
      const saved = await files.putStream(key, bodyChunks(c.req.raw.body, new Uint8Array()), "application/vnd.apache.parquet");
      byteSize = saved.size;
    } else {
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      if (bytes.byteLength > UPLOAD_MAX) return c.json({ error: "too_large" }, 413);
      byteSize = bytes.byteLength;
      await files.put(key, bytes, "application/vnd.apache.parquet");
    }
    if (byteSize === 0) return c.json({ error: "invalid_request" }, 400);
    const probe = await probeParquet(files, key, byteSize);
    return c.json({
      sourceId,
      objectKey: key,
      byteSize,
      rowCount: probe.rowCount,
      columns: probe.columns,
      preview: probe.preview,
      copyIntoDatabase: byteSize <= COPY_MAX_BYTES && probe.rowCount <= COPY_MAX_ROWS
    });
  });

  app.post("/api/projects/:id/sources", async (c) => {
    const projectId = c.req.param("id");
    const g = await guard(c, "item.upload", projectId);
    if (!g.ok) return g.response;
    if (!files) return c.json({ error: "files_not_configured" }, 503);
    const body = (await c.req.json()) as {
      sourceId?: string;
      kind?: StoredSource["kind"];
      ref?: string;
      revision?: string;
      split?: string;
      columnsMap?: ColumnMap;
      token?: string;
    };
    if (!body.kind || !body.ref || !body.revision || !body.columnsMap?.text) return c.json({ error: "invalid_request" }, 400);
    const sourceId = body.sourceId ? safeSourceId(body.sourceId) : createId();
    if (!sourceId) return c.json({ error: "invalid_request" }, 400);
    let key = datasetKey(projectId, sourceId);
    let byteSize = 0;
    if (body.kind === "huggingface") {
      try {
        const list = await fetchHf(
          `https://datasets-server.huggingface.co/parquet?dataset=${encodeURIComponent(body.ref)}&split=${encodeURIComponent(body.split ?? "train")}&revision=${encodeURIComponent(body.revision)}`,
          body.token
        );
        if (!list.ok) return c.json({ error: "huggingface_unavailable" }, 502);
        const listed = (await list.json()) as { parquet_files?: Array<{ url: string }> };
        const urls = (listed.parquet_files ?? []).map((file) => file.url).filter(Boolean);
        if (urls.length === 0) return c.json({ error: "no_parquet" }, 400);
        const shards: Array<{ objectKey: string; byteSize: number; rowCount: number; rowGroups: Awaited<ReturnType<typeof probeParquet>>["rowGroups"]; columns: string[] }> = [];
        for (const [i, url] of urls.entries()) {
          const shardKey = i === 0 ? key : `d_${projectId}/${sourceId}-${i}.parquet`;
          const file = await fetchHf(url, body.token);
          if (!file.ok) return c.json({ error: "huggingface_unavailable" }, 502);
          let shardSize = 0;
          if (files.putStream && file.body) {
            const saved = await files.putStream(shardKey, bodyChunks(file.body, new Uint8Array()), "application/vnd.apache.parquet");
            shardSize = saved.size;
          } else {
            const bytes = new Uint8Array(await file.arrayBuffer());
            if (bytes.byteLength > UPLOAD_MAX) return c.json({ error: "too_large" }, 413);
            shardSize = bytes.byteLength;
            await files.put(shardKey, bytes, "application/vnd.apache.parquet");
          }
          const probe = await probeParquet(files, shardKey, shardSize);
          const rewritten = await rewriteOversizedGroups(files, shardKey, shardSize, probe.rowGroups);
          shards.push({ objectKey: shardKey, byteSize: rewritten.size, rowCount: rewritten.rowCount, rowGroups: rewritten.rowGroups, columns: probe.columns });
          byteSize += shardSize;
        }
        const rowCount = shards.reduce((sum, shard) => sum + shard.rowCount, 0);
        const source: StoredSource = {
          id: sourceId,
          projectId,
          kind: body.kind,
          ref: body.ref,
          revision: body.revision,
          config: null,
          split: body.split ?? null,
          columns: shards[0]?.columns ?? [],
          sampling: "head",
          seed: 1,
          license: null,
          createdAt: new Date().toISOString(),
          objectKey: key,
          rowCount,
          byteSize,
          columnsMap: body.columnsMap,
          searchReady: false
        };
        await saveSourceFiles(db, source, shards);
        const jobId = createId();
        await db.run(
          "INSERT INTO jobs (id, project_id, kind, status, cursor, total, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          [jobId, projectId, "search", "running", 0, rowCount, JSON.stringify({}), new Date().toISOString()]
        );
        return c.json({ id: source.id, rowCount: source.rowCount, searchReady: false, jobId });
      } catch {
        return c.json({ error: "huggingface_unavailable" }, 502);
      }
    } else if (body.kind === "url_s3") {
      if (/[\\/\0]|\.\./.test(body.ref) && !body.ref.startsWith("d_")) return c.json({ error: "invalid_request" }, 400);
      key = body.ref;
      const stored = await files.get(key, { start: 0, end: 0 });
      if (!stored) return c.json({ error: "not_found" }, 404);
      byteSize = stored.totalSize;
    } else {
      const stored = await files.get(key);
      if (!stored) return c.json({ error: "not_found" }, 404);
      byteSize = stored.totalSize;
    }
    const probe = await probeParquet(files, key, byteSize);
    const rewritten = await rewriteOversizedGroups(files, key, byteSize, probe.rowGroups);
    const source: StoredSource = {
      id: sourceId,
      projectId,
      kind: body.kind,
      ref: body.ref,
      revision: body.revision,
      config: null,
      split: body.split ?? null,
      columns: probe.columns,
      sampling: "head",
      seed: 1,
      license: null,
      createdAt: new Date().toISOString(),
      objectKey: key,
      rowCount: rewritten.rowCount,
      byteSize: rewritten.size,
      columnsMap: body.columnsMap,
      searchReady: false
    };
    await saveSource(db, source, rewritten.rowGroups);
    const jobId = createId();
    await db.run(
      "INSERT INTO jobs (id, project_id, kind, status, cursor, total, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [jobId, projectId, "search", "running", 0, rewritten.rowCount, JSON.stringify({}), new Date().toISOString()]
    );
    return c.json({ id: source.id, rowCount: source.rowCount, searchReady: false, jobId });
  });

  app.post("/api/verify/import-files", async (c) => {
    const g = await signedInManager(c);
    if (!g.ok) return g.response;
    if (!files) return c.json({ error: "files_not_configured" }, 503);
    const form = await c.req.parseBody();
    const train = form.train;
    const test = form.test;
    if (!(train instanceof File) || !(test instanceof File)) return c.json({ error: "invalid_request" }, 400);
    const projectName = String(form.projectName ?? "PII");
    const dataset = String(form.dataset ?? "");
    const revision = String(form.revision ?? "");
    const overlap = Number(form.overlap ?? 0.1);
    if (!dataset || !revision) return c.json({ error: "invalid_request" }, 400);
    const trainKey = `d_pii/${createId()}-train.parquet`;
    const testKey = `d_pii/${createId()}-test.parquet`;
    if (train.size > UPLOAD_MAX || test.size > UPLOAD_MAX) return c.json({ error: "too_large" }, 413);
    const saveUpload = async (key: string, file: File) => {
      if (files.putStream && typeof file.stream === "function") {
        await files.putStream(key, bodyChunks(file.stream(), new Uint8Array()), "application/vnd.apache.parquet");
        return;
      }
      await files.put(key, new Uint8Array(await file.arrayBuffer()), "application/vnd.apache.parquet");
    };
    await saveUpload(trainKey, train);
    await saveUpload(testKey, test);
    const trainProbe = await probeParquet(files, trainKey, train.size);
    const testProbe = await probeParquet(files, testKey, test.size);
    let doubleChecked: string[] = [];
    try {
      const splits: PiiImportSplit[] = [
        { split: "test", rows: await readAllParquet(files, testKey, test.size, testProbe.rowCount) },
        { split: "train", rows: await readAllParquet(files, trainKey, train.size, trainProbe.rowCount) }
      ];
      const prepared = preparePiiRows(splits, overlap);
      doubleChecked = prepared.filter((row) => row.slots > 1).map((row) => row.recordId);
      const created = await importPii(db, [{ split: "test", rows: [] }, { split: "train", rows: [] }], {
        projectName,
        dataset,
        revision,
        overlap
      });
      const labels = [...new Set(prepared.flatMap((row) => ((row.content.entities as Array<{ label?: string }>) ?? []).map((entity) => entity.label).filter((label): label is string => Boolean(label))))].sort();
      if (labels.length > 0) {
        const current = await db.get<{ id: string; data_json: string }>("SELECT id, data_json FROM label_set_versions WHERE project_id = ? ORDER BY version DESC LIMIT 1", [created.projectId]);
        if (current) {
          const set = JSON.parse(current.data_json) as { labels: Array<{ id: string; name: string; meaning: string; color: string; key: null; order: number; archived: boolean }> };
          const palette = ["#B8F28A", "#7FD0FF", "#FF9DB8", "#FFB057", "#FFE94D"];
          set.labels = labels.map((name, i) => ({ id: name, name, meaning: "", color: palette[i % palette.length]!, key: null, order: i, archived: false }));
          await db.run("INSERT INTO label_set_versions (id, project_id, version, data_json) VALUES (?, ?, 2, ?)", [createId(), created.projectId, JSON.stringify({ ...set, version: 2 })]);
        }
      }
      if (g.actor) await addMember(created.projectId, g.actor);
      const jobId = createId();
      await db.run(
        "INSERT INTO jobs (id, project_id, kind, status, cursor, total, data_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [
          jobId,
          created.projectId,
          "pii-import",
          "running",
          0,
          trainProbe.rowCount + testProbe.rowCount,
          JSON.stringify({
            trainKey,
            testKey,
            trainRows: trainProbe.rowCount,
            testRows: testProbe.rowCount,
            trainSize: train.size,
            testSize: test.size,
            overlap,
            split: "test",
            doubleChecked
          }),
          new Date().toISOString()
        ]
      );
      return c.json({ projectId: created.projectId, jobId, total: trainProbe.rowCount + testProbe.rowCount });
    } catch (err) {
      await files.delete(trainKey);
      await files.delete(testKey);
      return c.json({ error: err instanceof Error ? err.message : "import_failed" }, 400);
    }
  });

  app.get("/api/projects/:id/sources", async (c) => {
    const projectId = c.req.param("id");
    const g = await guard(c, "annotation.read_own", projectId);
    if (!g.ok) return g.response;
    const source = await sourceOf(db, projectId);
    if (!source) return c.json(null);
    const { objectKey: _key, ...safe } = source;
    return c.json(safe);
  });
}
