import { describe, expect, it } from "vitest";
import { itemTags, missingTags, sameAnswer, type AnswerPayload, type Item, type SampleField } from "../src/index.js";

const field = (id: string, name: string, filledBy: SampleField["filledBy"]): SampleField => ({
  id, name, meaning: "", kind: "text", options: [], filledBy, required: filledBy === "annotator", visibleToAnnotator: false, inAgreement: false, order: 0, archived: false
});
const span = (id: string, label: string, start: number): AnswerPayload => ({ type: "span", id, label, start, end: start + 2, quote: "ab", origin: "human" });

describe("tags", () => {
  it("replaces a value from the data instead of adding a second tag beside it", () => {
    const item = { datasetTags: { fakultas: "FEB", kosong: "" } } as unknown as Item;
    const set = (fieldId: string, value: string) => ({ id: "r", projectId: "p", itemId: "i", fieldId, actorId: "a", value, createdAt: "2026-01-01T00:00:00.000Z" });
    const fields = [field("fakultas", "Faculty", "dataset"), field("asal", "Asal", "organizer")];
    expect(itemTags(item, fields, [set("fakultas", "FILKOM"), set("asal", "Survei")])).toEqual({ fakultas: "FILKOM", Asal: "Survei" });
  });

  it("counts a required tag as missing until it has a value, and zero is a value", () => {
    const fields = [field("n", "N", "annotator")];
    expect(missingTags(fields, { n: " " })).toHaveLength(1);
    expect(missingTags(fields, { n: 0 })).toHaveLength(0);
  });

  it("sees a difference after an equal first label, but not in ids or tags", () => {
    const one = [span("1", "x", 0)];
    expect(sameAnswer(one, [span("2", "x", 0), { type: "sample_tags", values: { n: 1 } }])).toBe(true);
    expect(sameAnswer(one, [span("2", "x", 0), span("3", "x", 5)])).toBe(false);
  });
});
