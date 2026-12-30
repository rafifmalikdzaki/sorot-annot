import { describe, expect, it } from "vitest";
import {
  InvalidTransitionError,
  deriveItemStatus,
  transitionItemStatus
} from "../src/state-machine.js";
import type { AnnotationRevision, Decision } from "../src/domain.js";

function makeRev(overrides: Partial<AnnotationRevision> = {}): AnnotationRevision {
  return {
    id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
    itemId: "01ARZ3NDEKTSV4RRFFQ69G5FA1",
    projectId: "01ARZ3NDEKTSV4RRFFQ69G5FA0",
    actorId: "u1",
    parentId: null,
    kind: "submit",
    labelSetVersion: 1,
    guidelineVersion: 1,
    seconds: 12,
    payload: [{ type: "class", label: "positif" }],
    flags: [],
    submittedAt: "2026-12-30T00:00:00.000Z",
    createdAt: "2026-12-30T00:00:00.000Z",
    ...overrides
  };
}

function makeDecision(overrides: Partial<Decision> = {}): Decision {
  return {
    id: "01ARZ3NDEKTSV4RRFFQ69G5FB0",
    itemId: "01ARZ3NDEKTSV4RRFFQ69G5FA1",
    projectId: "01ARZ3NDEKTSV4RRFFQ69G5FA0",
    reviewerId: "r1",
    segment: null,
    labelId: "positif",
    action: "approve",
    reason: "Sepakat",
    createdAt: "2026-12-30T01:00:00.000Z",
    ...overrides
  };
}

describe("item state machine", () => {
  it("allows valid transitions and rejects invalid ones with InvalidTransitionError", () => {
    expect(transitionItemStatus("assigned", "start")).toBe("in_progress");
    expect(transitionItemStatus("in_progress", "submit")).toBe("submitted");
    expect(transitionItemStatus("submitted", "auto_approve")).toBe("approved");
    expect(transitionItemStatus("submitted", "flag_review")).toBe("needs_review");
    expect(transitionItemStatus("needs_review", "approve")).toBe("approved");
    expect(transitionItemStatus("needs_review", "request_revision")).toBe("in_progress");
    expect(transitionItemStatus("needs_review", "conflict")).toBe("tie_break");
    expect(transitionItemStatus("tie_break", "approve")).toBe("approved");

    expect(() => transitionItemStatus("assigned", "approve")).toThrow(InvalidTransitionError);
    expect(() => transitionItemStatus("approved", "start")).toThrow(InvalidTransitionError);
  });

  it("derives status deterministically from revisions and decisions", () => {
    // No revisions -> assigned
    expect(deriveItemStatus([], [])).toBe("assigned");

    // Draft only -> in_progress
    expect(
      deriveItemStatus([makeRev({ kind: "draft", submittedAt: null })], [])
    ).toBe("in_progress");

    // Single annotator submit -> needs_review
    expect(deriveItemStatus([makeRev({ actorId: "u1" })], [])).toBe("needs_review");

    // Two annotators unanimously agree -> approved
    expect(
      deriveItemStatus(
        [
          makeRev({ id: "01ARZ3NDEKTSV4RRFFQ69G5FA2", actorId: "u1" }),
          makeRev({ id: "01ARZ3NDEKTSV4RRFFQ69G5FA3", actorId: "u2" })
        ],
        []
      )
    ).toBe("approved");

    // Unanimous agreement but organizer sampled for review -> needs_review
    expect(
      deriveItemStatus(
        [
          makeRev({ id: "01ARZ3NDEKTSV4RRFFQ69G5FA2", actorId: "u1" }),
          makeRev({ id: "01ARZ3NDEKTSV4RRFFQ69G5FA3", actorId: "u2" })
        ],
        [],
        { sampledForReview: true }
      )
    ).toBe("needs_review");

    // Two annotators disagree -> needs_review
    expect(
      deriveItemStatus(
        [
          makeRev({ id: "01ARZ3NDEKTSV4RRFFQ69G5FA2", actorId: "u1", payload: [{ type: "class", label: "positif" }] }),
          makeRev({ id: "01ARZ3NDEKTSV4RRFFQ69G5FA3", actorId: "u2", payload: [{ type: "class", label: "negatif" }] })
        ],
        []
      )
    ).toBe("needs_review");

    // Unsure or skipped flag forces needs_review even if labels match
    expect(
      deriveItemStatus(
        [
          makeRev({ id: "01ARZ3NDEKTSV4RRFFQ69G5FA2", actorId: "u1", flags: ["unsure"] }),
          makeRev({ id: "01ARZ3NDEKTSV4RRFFQ69G5FA3", actorId: "u2" })
        ],
        []
      )
    ).toBe("needs_review");

    // Reviewer requests revision -> in_progress
    expect(
      deriveItemStatus(
        [makeRev({ actorId: "u1" })],
        [makeDecision({ action: "request_revision", labelId: null })]
      )
    ).toBe("in_progress");

    // Two reviewers disagree -> tie_break
    expect(
      deriveItemStatus(
        [makeRev({ actorId: "u1" })],
        [
          makeDecision({ id: "01ARZ3NDEKTSV4RRFFQ69G5FB1", reviewerId: "r1", labelId: "positif" }),
          makeDecision({ id: "01ARZ3NDEKTSV4RRFFQ69G5FB2", reviewerId: "r2", labelId: "negatif" })
        ]
      )
    ).toBe("tie_break");

    // Third reviewer resolves tie_break -> approved
    expect(
      deriveItemStatus(
        [makeRev({ actorId: "u1" })],
        [
          makeDecision({ id: "01ARZ3NDEKTSV4RRFFQ69G5FB1", reviewerId: "r1", labelId: "positif", createdAt: "2026-12-30T01:00:00.000Z" }),
          makeDecision({ id: "01ARZ3NDEKTSV4RRFFQ69G5FB2", reviewerId: "r2", labelId: "negatif", createdAt: "2026-12-30T02:00:00.000Z" }),
          makeDecision({ id: "01ARZ3NDEKTSV4RRFFQ69G5FB3", reviewerId: "r3", action: "tie_break_approve", labelId: "positif", createdAt: "2026-12-30T03:00:00.000Z" })
        ]
      )
    ).toBe("approved");
  });
});
