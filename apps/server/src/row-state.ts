import {
  deriveItemStatus,
  latestSubmitted,
  type AnnotationRevision,
  type Decision,
  type Project
} from "@sorot/core";
import type { DbPort } from "./db/port.js";

export type StoredRowState = "open" | "partial" | "decision" | "done";

const parse = <T>(row: { data_json: string }) => JSON.parse(row.data_json) as T;

export function stateOf(revisions: AnnotationRevision[], decisions: Decision[], perItem: number): StoredRowState {
  const submitted = latestSubmitted(revisions);
  const status = deriveItemStatus(revisions, decisions, { minAnnotatorsForAutoApprove: perItem });
  const flagged = submitted.some((r) => r.flags.length > 0);
  if (status === "approved") return "done";
  if (status === "assigned" || status === "in_progress") return "open";
  if (status === "tie_break" || flagged || submitted.length >= perItem) return "decision";
  return "partial";
}

async function perItemOf(db: DbPort, projectId: string): Promise<number> {
  const row = await db.get<{ data_json: string }>("SELECT data_json FROM projects WHERE id = ?", [projectId]);
  return row ? (parse<Project>(row).annotatorsPerItem ?? 2) : 2;
}

/** Recomputes one row's stored state from its answers and decisions. */
export async function refreshItemState(db: DbPort, projectId: string, itemId: string): Promise<void> {
  const revisions = (
    await db.all<{ data_json: string }>("SELECT data_json FROM annotation_revisions WHERE item_id = ?", [itemId])
  ).map((r) => parse<AnnotationRevision>(r));
  const decisions = (await db.all<{ data_json: string }>("SELECT data_json FROM decisions WHERE item_id = ?", [itemId])).map((r) =>
    parse<Decision>(r)
  );
  const state = stateOf(revisions, decisions, await perItemOf(db, projectId));
  await db.run("UPDATE items SET row_state = ? WHERE id = ? AND project_id = ?", [state, itemId, projectId]);
}

/** Fills row_state for rows that do not have one yet, so overview counts stay in SQL. */
export async function ensureRowStates(db: DbPort, projectId: string): Promise<void> {
  const missing = await db.all<{ id: string }>("SELECT id FROM items WHERE project_id = ? AND row_state IS NULL", [projectId]);
  for (const row of missing) await refreshItemState(db, projectId, row.id);
}
