import { describe, expect, it } from "vitest";
import {
  AnswerPayloadSchema,
  buildMaskedText,
  entitiesKey,
  findPiiProblem,
  needsPiiComment,
  fromPiiPayload,
  piiOutcome,
  toPiiPayload,
  type PiiEntity
} from "../src/index.js";

// Invented example; the emoji checks that offsets count characters, not UTF-16 units.
const text = 'Halo 👋 {"id": "ZX-1"}, saya Sari.';
const id: PiiEntity = { start: 15, end: 19, label: "CUSTOMER_ID", text: "ZX-1", action: "mask" };
const name: PiiEntity = { start: 28, end: 32, label: "PERSON", text: "Sari", action: "mask" };

describe("PII verification rules", () => {
  it("masks exact character ranges and leaves kept spans visible", () => {
    expect(findPiiProblem(text, [name, id])).toBeNull();
    expect(buildMaskedText(text, [name, id])).toBe('Halo 👋 {"id": "[CUSTOMER_ID]"}, saya [PERSON].');
    expect(buildMaskedText(text, [id, { ...name, action: "retain" }])).toBe('Halo 👋 {"id": "[CUSTOMER_ID]"}, saya Sari.');
  });

  it("names the problem with an invalid span", () => {
    expect(findPiiProblem(text, [{ ...id, end: 999 }])).toBe("bad_range");
    expect(findPiiProblem(text, [{ ...id, start: 14 }])).toBe("text_mismatch");
    expect(findPiiProblem(text, [{ ...id, label: "nama orang" }])).toBe("bad_label");
    expect(findPiiProblem(text, [id, { ...id, label: "PERSON" }])).toBe("overlap");
  });

  it("treats equal spans as equal whatever their order, and round-trips answers", () => {
    expect(entitiesKey([id, name])).toBe(entitiesKey([name, id]));
    const answer = { entities: [id, name], maskOk: false, sentenceOk: false, sentenceFix: "Halo, saya Sari.", comment: "cek" };
    const payload = toPiiPayload(answer);
    for (const p of payload) expect(AnswerPayloadSchema.safeParse(p).success).toBe(true);
    expect(fromPiiPayload(payload)).toEqual(answer);
  });

  it("separates clean, changed and flagged answers", () => {
    const base = { entities: [id, name], maskOk: true, sentenceOk: true, sentenceFix: "", comment: "" };
    expect(piiOutcome([name, id], base)).toBe("clean");
    expect(piiOutcome([id, name], { ...base, sentenceOk: false })).toBe("flagged");
    expect(piiOutcome([id, name], { ...base, entities: [id], maskOk: false })).toBe("changed");
  });

  it("asks for a comment only when a complaint is otherwise unexplained", () => {
    const base = { entities: [id, name], maskOk: true, sentenceOk: true, sentenceFix: "", comment: "" };
    const needs = (extra: object) => needsPiiComment([id, name], { ...base, ...extra });
    expect(needs({})).toBe(false);
    expect(needs({ sentenceOk: false })).toBe(true);
    expect(needs({ sentenceOk: false, sentenceFix: "Halo." })).toBe(false);
    expect(needs({ maskOk: false, sentenceOk: false, sentenceFix: "Halo." })).toBe(true);
    expect(needs({ maskOk: false, entities: [id] })).toBe(false);
    expect(needs({ sentenceOk: false, comment: "typo" })).toBe(false);
  });
});
