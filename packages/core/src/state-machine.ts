import type { AnnotationRevision, Decision } from "./domain.js";
import type { AnswerPayload } from "./payloads.js";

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

function canonicalPayloadKey(payload: AnswerPayload[]): string {
  const normalized = payload
    .filter((p) => p.type !== "sample_tags")
    .map((p) => JSON.stringify(p))
    .sort();
  return JSON.stringify(normalized);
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
    const latest = sortedDecisions[sortedDecisions.length - 1];
    if (latest) {
      if (latest.action === "tie_break_approve") {
        return "approved";
      }
      if (latest.action === "request_revision") {
        return "in_progress";
      }
    }

    // Check reviewer decisions by distinct reviewerId
    const latestByReviewer = new Map<string, Decision>();
    for (const d of sortedDecisions) {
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

  // Group latest revision per actor
  const latestByActor = new Map<string, AnnotationRevision>();
  const sortedRevs = [...revisions].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const rev of sortedRevs) {
    latestByActor.set(rev.actorId, rev);
  }

  const submitted = [...latestByActor.values()].filter((r) => r.submittedAt !== null);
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
