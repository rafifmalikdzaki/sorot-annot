import { describe, expect, it } from "vitest";
import {
  addPayloadCommand,
  createAppendRevision,
  removeSpanCommand,
  replacePayloadCommand
} from "../src/commands.js";
import type { AnswerPayload } from "../src/payloads.js";

describe("annotation commands (apply & invert) and append-only revisions", () => {
  it("cascades relation deletion when removing a span and restores both on invert", () => {
    const initial: AnswerPayload[] = [
      { type: "span", id: "s1", label: "PER", start: 0, end: 4, quote: "Budi" },
      { type: "span", id: "s2", label: "ORG", start: 15, end: 17, quote: "UB" },
      { type: "relation", id: "r1", from: "s1", to: "s2", label: "studies_at" }
    ];

    const cmd = removeSpanCommand("s1");
    const afterDelete = cmd.apply(initial);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0]).toMatchObject({ type: "span", id: "s2" });

    const restored = cmd.invert(afterDelete);
    expect(restored).toHaveLength(3);
    expect(restored).toEqual(initial);
  });

  it("applies and inverts addPayloadCommand and replacePayloadCommand", () => {
    const initial: AnswerPayload[] = [];
    const span: AnswerPayload = {
      type: "span",
      id: "s1",
      label: "LOC",
      start: 0,
      end: 6,
      quote: "Malang"
    };

    const addCmd = addPayloadCommand(span);
    const added = addCmd.apply(initial);
    expect(added).toEqual([span]);
    expect(addCmd.invert(added)).toEqual(initial);

    const updated: AnswerPayload = { ...span, label: "CITY" };
    const repCmd = replacePayloadCommand(0, updated);
    const replaced = repCmd.apply(added);
    expect(replaced).toEqual([updated]);
    expect(repCmd.invert(replaced)).toEqual(added);
  });

  it("always appends a new revision for submit, undo, and restore with parentId and versions", () => {
    const r1 = createAppendRevision({
      projectId: "01ARZ3NDEKTSV4RRFFQ69G5FA0",
      itemId: "01ARZ3NDEKTSV4RRFFQ69G5FA1",
      actorId: "u1",
      parentId: null,
      kind: "submit",
      labelSetVersion: 1,
      guidelineVersion: 2,
      seconds: 15,
      payload: [{ type: "class", label: "positif" }],
      flags: []
    });

    const r2 = createAppendRevision({
      projectId: r1.projectId,
      itemId: r1.itemId,
      actorId: "u1",
      parentId: r1.id,
      kind: "undo",
      labelSetVersion: 1,
      guidelineVersion: 2,
      seconds: 3,
      payload: [],
      flags: []
    });

    const r3 = createAppendRevision({
      projectId: r1.projectId,
      itemId: r1.itemId,
      actorId: "u1",
      parentId: r2.id,
      kind: "restore",
      labelSetVersion: 2,
      guidelineVersion: 3,
      seconds: 2,
      payload: r1.payload,
      flags: []
    });

    expect(r1.id).not.toBe(r2.id);
    expect(r2.parentId).toBe(r1.id);
    expect(r3.parentId).toBe(r2.id);
    expect(r3.labelSetVersion).toBe(2);
    expect(r3.guidelineVersion).toBe(3);
  });
});
