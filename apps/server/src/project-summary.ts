import type { Context, Hono } from "hono";
import type { Actor, Project } from "@sorot/core";
import type { DbPort } from "./db/port.js";

/** What one card on the Projects page shows. */
export interface ProjectSummary {
  id: string;
  /** Managers: every row. Everyone else: the rows that are theirs to do. */
  total: number;
  /** Managers: rows with at least one answer. Everyone else: rows they did themselves. */
  done: number;
  lastActivity: string | null;
  /** Password resets this viewer can help with. */
  resetRequests: number;
}

type SignedIn = { ok: true; actor: Actor | null } | { ok: false; response: Response };

interface Deps {
  db: DbPort;
  signedIn: (c: Context) => Promise<SignedIn>;
  resetRequests: () => Promise<Map<string, unknown>>;
  mayReset: (by: { id: string; role: string }, target: { id: string; role: string }) => boolean;
}

type Count = { project_id: string; n: number; last?: string | null };

const byProject = (rows: Count[]) => new Map(rows.map((r) => [r.project_id, { n: Number(r.n), last: r.last ?? null }]));
const latest = (...times: Array<string | null | undefined>) => times.filter((x): x is string => !!x).sort().at(-1) ?? null;

export function registerProjectSummary(app: Hono, { db, signedIn, resetRequests, mayReset }: Deps): void {
  app.get("/api/projects/summary", async (c) => {
    const who = await signedIn(c);
    if (!who.ok) return who.response;
    const { actor } = who;
    const everything = !actor || actor.role === "admin";
    const ids = everything ? [] : [...new Set(actor.projectIds)];
    if (!everything && ids.length === 0) return c.json({ projects: [] });
    const mine = everything ? "1 = 1" : `project_id IN (${ids.map(() => "?").join(", ")})`;
    const projects = (
      await db.all<{ data_json: string }>(`SELECT data_json FROM projects WHERE ${mine.replace("project_id", "id")}`, ids)
    ).map((r) => JSON.parse(r.data_json) as Project);
    const rows = db.all<Count>(`SELECT project_id, COUNT(*) AS n FROM items WHERE ${mine} GROUP BY project_id`, ids);

    if (!actor || actor.role === "admin" || actor.role === "organizer") {
      const [items, answers, decisions, waiting] = await Promise.all([
        rows,
        db.all<Count>(
          `SELECT project_id, COUNT(DISTINCT item_id) AS n, MAX(created_at) AS last
           FROM annotation_revisions WHERE submitted = 1 AND ${mine} GROUP BY project_id`,
          ids
        ),
        db.all<Count>(`SELECT project_id, COUNT(*) AS n, MAX(created_at) AS last FROM decisions WHERE ${mine} GROUP BY project_id`, ids),
        actor ? waitingResets(actor) : new Map<string, number>()
      ]);
      const [total, answered, decided] = [byProject(items), byProject(answers), byProject(decisions)];
      const sources = await db.all<{ project_id: string; data_json: string }>(
        `SELECT project_id, data_json FROM dataset_sources WHERE ${mine}`,
        ids
      );
      const parquet = new Map(sources.map((row) => [row.project_id, Number((JSON.parse(row.data_json) as { rowCount?: number }).rowCount ?? 0)]));
      return c.json({
        projects: projects.map(({ id }): ProjectSummary => ({
          id,
          total: parquet.get(id) || total.get(id)?.n || 0,
          done: answered.get(id)?.n ?? 0,
          lastActivity: latest(answered.get(id)?.last, decided.get(id)?.last),
          resetRequests: waiting.get(id) ?? 0
        }))
      });
    }

    // Only this person's own work: a team count here would hint at answers that are still hidden from them.
    const own = [...ids, actor.id];
    const [items, answers, decisions, given] = await Promise.all([
      rows,
      db.all<Count>(
        `SELECT project_id, COUNT(DISTINCT item_id) AS n, MAX(created_at) AS last
         FROM annotation_revisions WHERE submitted = 1 AND ${mine} AND actor_id = ? GROUP BY project_id`,
        own
      ),
      db.all<Count>(
        `SELECT project_id, COUNT(DISTINCT item_id) AS n, MAX(created_at) AS last
         FROM decisions WHERE ${mine} AND reviewer_id = ? GROUP BY project_id`,
        own
      ),
      db.all<Count>(`SELECT project_id, COUNT(*) AS n FROM assignments WHERE ${mine} AND annotator_id = ? GROUP BY project_id`, own)
    ]);
    const [total, answered, decided, assigned] = [byProject(items), byProject(answers), byProject(decisions), byProject(given)];
    return c.json({
      projects: projects.map(({ id, workflow }): ProjectSummary => {
        const verifying = workflow === "pii_verify";
        // Outside verification a reviewer decides on rows instead of answering them.
        const done = (actor.role === "reviewer" && !verifying ? decided : answered).get(id)?.n ?? 0;
        return {
          id,
          total: Math.max(done, (verifying ? assigned : total).get(id)?.n ?? 0),
          done,
          lastActivity: latest(answered.get(id)?.last, decided.get(id)?.last),
          resetRequests: 0
        };
      })
    });
  });

  async function waitingResets(actor: Actor): Promise<Map<string, number>> {
    const requests = await resetRequests();
    const counts = new Map<string, number>();
    if (requests.size === 0) return counts;
    const asked = [...requests.keys()];
    const users = await db.all<{ id: string; role: string }>(
      `SELECT id, role FROM users WHERE active = 1 AND id IN (${asked.map(() => "?").join(", ")})`,
      asked
    );
    const helpable = new Set(users.filter((u) => mayReset(actor, u)).map((u) => u.id));
    const seen = new Set<string>();
    for (const row of await db.all<{ project_id: string; data_json: string }>(
      "SELECT project_id, data_json FROM members WHERE project_id IS NOT NULL"
    )) {
      const userId = (JSON.parse(row.data_json) as { userId?: string }).userId;
      const key = `${row.project_id}:${userId}`;
      if (!userId || !helpable.has(userId) || seen.has(key)) continue;
      seen.add(key);
      counts.set(row.project_id, (counts.get(row.project_id) ?? 0) + 1);
    }
    return counts;
  }
}
