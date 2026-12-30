import { sortEntities, toCodePoints, type PiiEntity } from "@sorot/core";

export interface TextRange {
  start: number;
  end: number;
}

const overlaps = (a: TextRange, b: TextRange) => a.start < b.end && b.start < a.end;

/** Drops spaces from both ends of a selection; null when nothing is left. */
export function trimRange(text: string, range: TextRange): TextRange | null {
  const chars = toCodePoints(text);
  let { start, end } = range;
  while (start < end && /\s/.test(chars[start]!)) start += 1;
  while (end > start && /\s/.test(chars[end - 1]!)) end -= 1;
  return start < end ? { start, end } : null;
}

/** Index of the single mark a selection touches; selecting over one mark moves its edges. */
export function touchedMark(entities: readonly PiiEntity[], range: TextRange): number | null {
  const hits = entities.flatMap((e, i) => (overlaps(e, range) ? [i] : []));
  return hits.length === 1 ? hits[0]! : null;
}

/** Puts one mark in place, removing any it would overlap. */
export function placeMark(
  text: string,
  entities: readonly PiiEntity[],
  range: TextRange,
  label: string,
  action: PiiEntity["action"],
  replacing: number | null = null
): PiiEntity[] {
  const chars = toCodePoints(text);
  const mark: PiiEntity = { ...range, label, action, text: chars.slice(range.start, range.end).join("") };
  return sortEntities([...entities.filter((e, i) => i !== replacing && !overlaps(e, range)), mark]);
}

/** Moves one edge by a character; null when that is not possible. */
export function nudge(text: string, entities: readonly PiiEntity[], index: number, edge: "start" | "end", by: 1 | -1) {
  const mark = entities[index];
  if (!mark) return null;
  const range = { start: mark.start, end: mark.end, [edge]: mark[edge] + by };
  if (range.start < 0 || range.end > toCodePoints(text).length || range.start >= range.end) return null;
  if (entities.some((e, i) => i !== index && overlaps(e, range))) return null;
  return placeMark(text, entities, range, mark.label, mark.action, index);
}
