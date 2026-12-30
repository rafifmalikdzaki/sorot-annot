import type { SqlParam } from "../db/port.js";

export type VerifyState = "open" | "decision" | "verified";

/**
 * Item state derived from append-only history; nothing here is stored.
 * - `fresh`: each person's latest submission, ignoring any made before the item was sent back.
 * - open: fewer than `minReviewers` answers, or a complaint on a shared row whose other reviewers have not answered.
 * - decision: someone changed or flagged it, or answers differ. verified: enough people signed off.
 *   A shared row can be verified before its extra answers arrive; a later one that differs brings it back to decision.
 */
export function stateCte(projectId: string, minReviewers: number, itemIds?: readonly string[]): { sql: string; params: SqlParam[] } {
  const only = itemIds ? ` AND {c} IN (${itemIds.map(() => "?").join(", ")})` : "";
  const p: SqlParam[] = [projectId, ...(itemIds ?? [])];
  // Without given rows, only rows someone has worked on are listed; every other row is open.
  const from = itemIds ? "items i" : "(SELECT item_id FROM agg UNION SELECT item_id FROM last_dec) x JOIN items i ON i.id = x.item_id";
  return {
    sql: `last_dec AS (
      SELECT d.item_id, d.action, d.created_at FROM decisions d
      WHERE d.project_id = ?${only.replace("{c}", "d.item_id")} AND NOT EXISTS (
        SELECT 1 FROM decisions n WHERE n.item_id = d.item_id AND (n.created_at, n.id) > (d.created_at, d.id))
    ), fresh AS (
      SELECT r.id, r.item_id, r.actor_id, r.outcome, r.answer_key, r.created_at FROM annotation_revisions r
      LEFT JOIN last_dec d ON d.item_id = r.item_id
      WHERE r.project_id = ?${only.replace("{c}", "r.item_id")} AND r.submitted = 1
        AND NOT (COALESCE(d.action, '') = 'request_revision' AND d.created_at >= r.created_at)
        AND NOT EXISTS (
          SELECT 1 FROM annotation_revisions n WHERE n.item_id = r.item_id AND n.actor_id = r.actor_id
            AND n.submitted = 1 AND (n.created_at, n.id) > (r.created_at, r.id))
    ), agg AS (
      SELECT item_id, COUNT(*) AS n, COUNT(DISTINCT answer_key) AS answers,
        SUM(CASE WHEN outcome = 'clean' THEN 0 ELSE 1 END) AS dirty
      FROM fresh GROUP BY item_id
    ), state AS (
      SELECT i.id AS item_id, i.position, i.slots, i.external_id, CASE
        WHEN d.action = 'approve' THEN 'verified'
        WHEN COALESCE(a.n, 0) < ? THEN 'open'
        WHEN a.n < i.slots AND a.dirty > 0 AND a.answers < 2 THEN 'open'
        WHEN a.dirty > 0 OR a.answers > 1 THEN 'decision'
        ELSE 'verified' END AS state
      FROM ${from} LEFT JOIN agg a ON a.item_id = i.id LEFT JOIN last_dec d ON d.item_id = i.id
      WHERE i.project_id = ?${only.replace("{c}", "i.id")}
    )`,
    params: [...p, ...p, minReviewers, ...p]
  };
}
