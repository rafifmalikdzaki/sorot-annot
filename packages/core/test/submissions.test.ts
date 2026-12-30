import { describe, expect, it } from "vitest";
import {
  busiestPair,
  createAppendRevision,
  deriveItemStatus,
  latestSubmitted,
  type AnswerPayload,
  type Decision,
  type RevisionKind
} from "../src/index.js";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 30, 0, minute)).toISOString();
const rev = (actorId: string, minute: number, payload: AnswerPayload[], kind: RevisionKind = "submit") =>
  createAppendRevision({
    projectId: "p", itemId: "i", actorId, parentId: null, kind,
    labelSetVersion: 1, guidelineVersion: 1, seconds: 1, payload, flags: [], now: at(minute)
  });
const span = (id: string, label = "A"): AnswerPayload => ({ type: "span", id, label, start: 0, end: 4, quote: "halo", origin: "human" });
const decision = (minute: number, action: Decision["action"]): Decision => ({
  id: `d${minute}`, itemId: "i", projectId: "p", reviewerId: "r", segment: null, labelId: null, action, reason: "x", createdAt: at(minute)
});

describe("submitted answers", () => {
  it("does not count undo as a submission", () => {
    expect(rev("a", 1, [], "undo").submittedAt).toBeNull();
    const old = { ...rev("a", 1, [], "undo"), submittedAt: at(1) };
    expect(latestSubmitted([old])).toEqual([]);
    expect(deriveItemStatus([old], [])).toBe("in_progress");
  });

  it("keeps the submitted answer when a newer draft exists", () => {
    const sent = rev("a", 1, [span("s1")]);
    const draft = rev("a", 2, [], "draft");
    expect(latestSubmitted([sent, draft])).toEqual([sent]);
    expect(deriveItemStatus([sent, draft], [])).toBe("needs_review");
  });

  it("treats identical spans and relations as agreement whatever their random ids", () => {
    const link = (from: string, to: string): AnswerPayload => ({ type: "relation", id: `${from}${to}`, from, to, label: "R" });
    const other = (id: string): AnswerPayload => ({ type: "span", id, label: "B", start: 5, end: 9, quote: "dunia", origin: "human" });
    const a = rev("a", 1, [span("s1"), other("s2"), link("s1", "s2")]);
    expect(deriveItemStatus([a, rev("b", 2, [other("x2"), span("x1"), link("x1", "x2")])], [])).toBe("approved");
    expect(deriveItemStatus([a, rev("b", 2, [other("x2"), span("x1"), link("x2", "x1")])], [])).toBe("needs_review");
    expect(deriveItemStatus([a, rev("b", 2, [span("x1", "C")])], [])).toBe("needs_review");
  });

  it("returns to review once a sent-back item is submitted again", () => {
    const first = [rev("a", 1, [span("s1")]), rev("b", 1, [span("s2", "B")])];
    const back = decision(5, "request_revision");
    expect(deriveItemStatus(first, [back])).toBe("in_progress");
    expect(deriveItemStatus([...first, rev("b", 6, [span("s3", "C")])], [back])).toBe("needs_review");
    expect(deriveItemStatus([...first, rev("b", 6, [span("s3")])], [back])).toBe("approved");
    // An approval given before the item was sent back no longer stands.
    expect(deriveItemStatus([...first, rev("b", 6, [span("s3", "C")])], [decision(4, "approve"), back])).toBe("needs_review");
  });

  it("compares the same two people throughout", () => {
    expect(busiestPair([["b", "a"], ["a", "b"], ["c", "a"]])).toEqual(["a", "b"]);
    expect(busiestPair([["a"]])).toBeNull();
  });
});
