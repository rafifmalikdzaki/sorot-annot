import { createId } from "./ids.js";
import type { AnswerPayload } from "./payloads.js";
import { toCodePoints } from "./unicode.js";

export type PiiAction = "mask" | "retain";

/** Offsets are zero-based Unicode code points; `end` is exclusive. */
export interface PiiEntity {
  start: number;
  end: number;
  label: string;
  text: string;
  action: PiiAction;
}

export type TagValue = string | number | string[] | null;
/** Sample tag values by tag id. */
export type TagValues = Record<string, TagValue>;

export interface PiiAnswer {
  entities: PiiEntity[];
  /** Were the dataset's original masks right? Null means not answered yet (drafts only). */
  maskOk: boolean | null;
  sentenceOk: boolean | null;
  /** Proposed replacement for a wrong sentence; empty when there is none. The original text never changes. */
  sentenceFix: string;
  comment: string;
  /** Sample tags this person filled in. They describe the row, so they never count as a disagreement. */
  tags?: TagValues;
}

export type PiiOutcome = "clean" | "changed" | "flagged";

export type PiiProblem = "bad_range" | "text_mismatch" | "bad_label" | "bad_action" | "overlap";

/** The negative label: a reviewer says this text is not personal data. It always stays visible. */
export const BENIGN_LABEL = "BENIGN";

export const PII_LABEL_RE = /^[A-Z][A-Z0-9_]*$/;

export function sortEntities<T extends { start: number; end: number }>(entities: readonly T[]): T[] {
  return [...entities].sort((a, b) => a.start - b.start || a.end - b.end);
}

export function findPiiProblem(text: string, entities: readonly PiiEntity[]): PiiProblem | null {
  const chars = toCodePoints(text);
  let previousEnd = 0;
  for (const e of sortEntities(entities)) {
    if (!Number.isInteger(e.start) || !Number.isInteger(e.end) || e.start < 0 || e.end <= e.start || e.end > chars.length) {
      return "bad_range";
    }
    if (chars.slice(e.start, e.end).join("") !== e.text) return "text_mismatch";
    if (!PII_LABEL_RE.test(e.label)) return "bad_label";
    if (e.action !== "mask" && e.action !== "retain") return "bad_action";
    if (e.label === BENIGN_LABEL && e.action !== "retain") return "bad_action";
    if (e.start < previousEnd) return "overlap";
    previousEnd = e.end;
  }
  return null;
}

export function buildMaskedText(text: string, entities: readonly PiiEntity[]): string {
  const chars = toCodePoints(text);
  let out = "";
  let cursor = 0;
  for (const e of sortEntities(entities)) {
    if (e.action !== "mask") continue;
    out += `${chars.slice(cursor, e.start).join("")}[${e.label}]`;
    cursor = e.end;
  }
  return out + chars.slice(cursor).join("");
}

/** Identical for identical spans, whoever drew them and in whatever order. */
export function entitiesKey(entities: readonly PiiEntity[]): string {
  return sortEntities(entities)
    .map((e) => `${e.start}:${e.end}:${e.label}:${e.action}`)
    .join("|");
}

export function piiAnswerKey(answer: PiiAnswer): string {
  return `${entitiesKey(answer.entities)}#${answer.maskOk ? 1 : 0}${answer.sentenceOk ? 1 : 0}`;
}

export function piiOutcome(original: readonly PiiEntity[], answer: PiiAnswer): PiiOutcome {
  if (entitiesKey(original) !== entitiesKey(answer.entities)) return "changed";
  return answer.maskOk && answer.sentenceOk ? "clean" : "flagged";
}

/** Every complaint must say what is wrong: through a changed mark, a proposed sentence, or a comment. */
export function needsPiiComment(original: readonly PiiEntity[], answer: PiiAnswer): boolean {
  if (answer.comment.trim()) return false;
  const marksUnexplained = answer.maskOk === false && entitiesKey(original) === entitiesKey(answer.entities);
  return marksUnexplained || (answer.sentenceOk === false && !answer.sentenceFix);
}

export function toPiiPayload(answer: PiiAnswer): AnswerPayload[] {
  return [
    ...sortEntities(answer.entities).map((e) => ({
      type: "span" as const,
      id: createId(),
      label: e.label,
      start: e.start,
      end: e.end,
      quote: e.text,
      action: e.action,
      origin: "human" as const
    })),
    ...([["mask_ok", answer.maskOk], ["sentence_ok", answer.sentenceOk]] as const).flatMap(([name, ok]) =>
      ok === null ? [] : [{ type: "class" as const, name, label: ok ? "yes" : "no", origin: "human" as const }]
    ),
    ...(answer.sentenceFix
      ? [{ type: "text" as const, name: "sentence_fix", text: answer.sentenceFix, links: [], origin: "human" as const }]
      : []),
    ...(answer.comment ? [{ type: "text" as const, name: "comment", text: answer.comment, links: [], origin: "human" as const }] : []),
    ...(answer.tags && Object.keys(answer.tags).length > 0 ? [{ type: "sample_tags" as const, values: answer.tags }] : [])
  ];
}

export function fromPiiPayload(payload: readonly AnswerPayload[]): PiiAnswer {
  const answer: PiiAnswer = { entities: [], maskOk: null, sentenceOk: null, sentenceFix: "", comment: "" };
  for (const p of payload) {
    if (p.type === "span") {
      answer.entities.push({ start: p.start, end: p.end, label: p.label, text: p.quote, action: p.action ?? "mask" });
    } else if (p.type === "class" && p.name === "mask_ok") {
      answer.maskOk = p.label === "yes";
    } else if (p.type === "class" && p.name === "sentence_ok") {
      answer.sentenceOk = p.label === "yes";
    } else if (p.type === "text" && p.name === "sentence_fix") {
      answer.sentenceFix = p.text;
    } else if (p.type === "text" && p.name === "comment") {
      answer.comment = p.text;
    } else if (p.type === "sample_tags") {
      answer.tags = p.values;
    }
  }
  return answer;
}

export interface PiiDifference {
  text: string;
  /** Null when this person left the text unmarked. */
  a: { label: string; action: PiiAction } | null;
  b: { label: string; action: PiiAction } | null;
}

/** label: same text, other label. mark: only one marked it, or masked against kept. answer: same marks, other verdict. */
export type PiiDisagreement = "agree" | "label" | "mark" | "boundary" | "answer";

/** How two people's answers to the same row differ; `kind` is the most serious difference. */
export function comparePii(a: PiiAnswer, b: PiiAnswer): { kind: PiiDisagreement; differences: PiiDifference[] } {
  const inA = new Set(a.entities.map((e) => entitiesKey([e])));
  const inB = new Set(b.entities.map((e) => entitiesKey([e])));
  const restB = b.entities.filter((e) => !inA.has(entitiesKey([e])));
  const mark = (e: PiiEntity) => ({ label: e.label, action: e.action });
  const differences: PiiDifference[] = [];
  const kinds = new Set<PiiDisagreement>();
  for (const x of a.entities.filter((e) => !inB.has(entitiesKey([e])))) {
    const at = restB.findIndex((y) => y.start < x.end && x.start < y.end);
    const y = at < 0 ? undefined : restB.splice(at, 1)[0];
    kinds.add(!y || (y.label === x.label && y.action !== x.action) ? "mark" : y.label !== x.label ? "label" : "boundary");
    differences.push({ text: x.text, a: mark(x), b: y ? mark(y) : null });
  }
  for (const y of restB) {
    kinds.add("mark");
    differences.push({ text: y.text, a: null, b: mark(y) });
  }
  if (a.maskOk !== b.maskOk || a.sentenceOk !== b.sentenceOk) kinds.add("answer");
  const kind = (["label", "mark", "boundary", "answer"] as const).find((k) => kinds.has(k)) ?? "agree";
  return { kind, differences };
}
