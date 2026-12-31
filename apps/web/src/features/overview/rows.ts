import {
  deriveItemStatus,
  isSubmitted,
  latestSubmitted,
  type AnnotationRevision,
  type AnswerPayload,
  type Decision,
  type Item
} from "@sorot/core";

/** open: nobody answered. partial: more people must answer. decision: a reviewer must choose. done: final. */
export type RowState = "open" | "partial" | "decision" | "done";
export const ROW_STATES: readonly RowState[] = ["done", "decision", "partial", "open"];

export interface Row {
  item: Item;
  number: number;
  text: string;
  split: string;
  /** Each person's newest submitted answer. */
  submitted: AnnotationRevision[];
  decisions: Decision[];
  state: RowState;
  /** The approved answer, or the first person's while there is none. */
  answer: AnswerPayload[];
  /** Every label used on this row, by id. */
  labels: string[];
}

export type ActivityKind = "submitted" | "changed" | "flagged" | "approve" | "request_revision";

export interface Activity {
  id: string;
  at: string;
  actorId: string;
  kind: ActivityKind;
  row: Row;
  answer: AnswerPayload[];
  note: string;
}

export function labelsOf(answer: readonly AnswerPayload[]): string[] {
  return answer.flatMap((p) => ("label" in p && typeof p.label === "string" ? [p.label] : []));
}

/** The text of an item, or the first other text it has, such as a question or a file name. */
export function textOf(item: Item): string {
  if (typeof item.content.text === "string") return item.content.text;
  const other = Object.values(item.content).find((v): v is string => typeof v === "string" && v !== "" && !v.startsWith("data:"));
  return other ?? item.externalId ?? item.id.slice(-6);
}

function groupByItem<T extends { itemId: string }>(list: readonly T[]): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const x of list) {
    const group = groups.get(x.itemId);
    if (group) group.push(x);
    else groups.set(x.itemId, [x]);
  }
  return groups;
}

export function buildRows(items: readonly Item[], revisions: readonly AnnotationRevision[], decisions: readonly Decision[], perItem: number): Row[] {
  const revisionsOf = groupByItem(revisions);
  const decisionsOf = groupByItem(decisions);
  return items.map((item, i) => {
    const mine = revisionsOf.get(item.id) ?? [];
    const decided = decisionsOf.get(item.id) ?? [];
    const submitted = latestSubmitted(mine);
    const status = deriveItemStatus(mine, decided, { minAnnotatorsForAutoApprove: perItem });
    const flagged = submitted.some((r) => r.flags.length > 0);
    const state: RowState =
      status === "approved"
        ? "done"
        : status === "assigned" || status === "in_progress"
          ? "open"
          : status === "tie_break" || flagged || submitted.length >= perItem
            ? "decision"
            : "partial";
    const approved = decided.findLast((d) => d.action !== "request_revision" && d.payload);
    const answer = approved?.payload ?? submitted[0]?.payload ?? [];
    return {
      item,
      number: i + 1,
      text: textOf(item),
      split: item.sourceRef?.split ?? item.batch,
      submitted,
      decisions: decided,
      state,
      answer,
      labels: [...new Set(approved?.payload ? labelsOf(answer) : submitted.flatMap((r) => labelsOf(r.payload)))]
    };
  });
}

/** Every submitted answer and decision, newest first. */
export function buildActivity(rows: readonly Row[], revisions: readonly AnnotationRevision[]): Activity[] {
  const rowOf = new Map(rows.map((r) => [r.item.id, r]));
  const seen = new Set<string>();
  const events: Activity[] = [];
  for (const r of [...revisions].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const row = rowOf.get(r.itemId);
    if (!row || !isSubmitted(r)) continue;
    const key = `${r.itemId} ${r.actorId}`;
    const kind = r.flags.length > 0 ? "flagged" : seen.has(key) ? "changed" : "submitted";
    seen.add(key);
    events.push({ id: r.id, at: r.createdAt, actorId: r.actorId, kind, row, answer: r.payload, note: r.skipReason ?? "" });
  }
  for (const row of rows) {
    for (const d of row.decisions) {
      const kind = d.action === "request_revision" ? "request_revision" : "approve";
      // Without a written reason the action itself is stored as the reason.
      const note = d.reason === d.action ? "" : d.reason;
      events.push({ id: d.id, at: d.createdAt, actorId: d.reviewerId, kind, row, answer: d.payload ?? [], note });
    }
  }
  return events.sort((a, b) => b.at.localeCompare(a.at));
}

export function countLabels(rows: readonly Row[]): Array<{ label: string; n: number }> {
  const counts = new Map<string, number>();
  for (const row of rows) for (const label of row.labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return [...counts].map(([label, n]) => ({ label, n })).sort((a, b) => b.n - a.n);
}
