import type { AnnotationRevision, Decision } from "./domain.js";
import type { AnswerPayload } from "./payloads.js";
import { latestSubmitted } from "./submissions.js";

export type ItemStatus =
  | "assigned"
  | "in_progress"
  | "submitted"
  | "needs_review"
  | "tie_break"
  | "approved";

export type ItemTransitionEvent =
  | "start"
  | "submit"
  | "auto_approve"
  | "flag_review"
  | "approve"
  | "request_revision"
  | "conflict";

export class InvalidTransitionError extends Error {
  readonly from: ItemStatus;
  readonly event: ItemTransitionEvent;

  constructor(from: ItemStatus, event: ItemTransitionEvent) {
    super(`Invalid item status transition: cannot apply "${event}" from "${from}"`);
    this.name = "InvalidTransitionError";
    this.from = from;
    this.event = event;
  }
}

const TRANSITIONS: Record<ItemStatus, Partial<Record<ItemTransitionEvent, ItemStatus>>> = {
  assigned: {
    start: "in_progress"
  },
  in_progress: {
    submit: "submitted"
  },
  submitted: {
    auto_approve: "approved",
    flag_review: "needs_review"
  },
  needs_review: {
    approve: "approved",
    request_revision: "in_progress",
    conflict: "tie_break"
  },
  tie_break: {
    approve: "approved"
  },
  approved: {}
};

export function transitionItemStatus(
  from: ItemStatus,
  event: ItemTransitionEvent
): ItemStatus {
  const next = TRANSITIONS[from][event];
  if (!next) {
    throw new InvalidTransitionError(from, event);
  }
  return next;
}

export interface DeriveStatusOptions {
  sampledForReview?: boolean;
  minAnnotatorsForAutoApprove?: number;
}

/** Same answer, same key: ignores random ids and where a value came from. */
function canonicalPayloadKey(payload: AnswerPayload[]): string {
  const keyOf = (p: AnswerPayload, refs: ReadonlyMap<string, string>): string => {
    const { id: _id, origin: _origin, initialDraft: _draft, ...rest } = p as AnswerPayload & Record<string, unknown>;
    const linked = p.type === "relation" ? { from: refs.get(p.from) ?? p.from, to: refs.get(p.to) ?? p.to } : {};
    return JSON.stringify(Object.entries({ ...rest, ...linked }).sort(([x], [y]) => (x < y ? -1 : 1)));
  };
  const refs = new Map<string, string>();
  for (const p of payload) if (p.type !== "relation" && "id" in p) refs.set(p.id, keyOf(p, refs));
  return JSON.stringify(
    payload
      .filter((p) => p.type !== "sample_tags")
      .map((p) => keyOf(p, refs))
      .sort()
  );
}

/** Whether two answers say the same thing, by the rule that decides if a row needs a decision. Tags don't count. */
export function sameAnswer(a: AnswerPayload[], b: AnswerPayload[]): boolean {
  return canonicalPayloadKey(a) === canonicalPayloadKey(b);
}

/**
 * Computes item status deterministically from append-only revisions and decisions.
 * Status is derived from history rather than stored as a separate source of truth.
 */
export function deriveItemStatus(
  revisions: readonly AnnotationRevision[],
  decisions: readonly Decision[],
  options: DeriveStatusOptions = {}
): ItemStatus {
  const minAnnotators = options.minAnnotatorsForAutoApprove ?? 2;

  if (decisions.length > 0) {
    const sortedDecisions = [...decisions].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt)
    );
    const latest = sortedDecisions[sortedDecisions.length - 1]!;
    if (latest.action === "tie_break_approve") {
      return "approved";
    }
    const sentBackIndex = sortedDecisions.findLastIndex((d) => d.action === "request_revision");
    const sentBack = sortedDecisions[sentBackIndex];
    if (sentBack === latest && !latestSubmitted(revisions).some((r) => r.createdAt > latest.createdAt)) {
      return "in_progress";
    }

    // Check reviewer decisions by distinct reviewerId
    const latestByReviewer = new Map<string, Decision>();
    for (const d of sortedDecisions.slice(sentBackIndex + 1)) {
      latestByReviewer.set(d.reviewerId, d);
    }
    const reviewerDecisions = [...latestByReviewer.values()].filter(
      (d) => d.action === "approve"
    );
    if (reviewerDecisions.length >= 2) {
      const distinctLabels = new Set(reviewerDecisions.map((d) => d.labelId ?? "__null__"));
      if (distinctLabels.size > 1) {
        return "tie_break";
      }
      return "approved";
    }
    if (reviewerDecisions.length === 1) {
      return "approved";
    }
  }

  if (revisions.length === 0) {
    return "assigned";
  }

  const submitted = latestSubmitted(revisions);
  if (submitted.length === 0) {
    return "in_progress";
  }

  // Any unsure, skipped, or broken_quote flag forces needs_review
  const hasBlockingFlag = submitted.some(
    (r) =>
      r.flags.includes("unsure") ||
      r.flags.includes("skipped") ||
      r.flags.includes("broken_quote")
  );
  if (hasBlockingFlag) {
    return "needs_review";
  }

  if (submitted.length < minAnnotators) {
    return "needs_review";
  }

  const keys = new Set(submitted.map((r) => canonicalPayloadKey(r.payload)));
  if (keys.size > 1) {
    return "needs_review";
  }

  if (options.sampledForReview) {
    return "needs_review";
  }

  return "approved";
}
