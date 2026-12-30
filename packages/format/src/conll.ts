import { toCodePoints } from "@sorot/core";
import type { SorotBundle } from "./sorot-json.js";
import type { BuildExportResult, ExportLoss } from "./tabular.js";

function tokenizeWithCodePoints(text: string): Array<{ word: string; start: number; end: number }> {
  const cps = toCodePoints(text);
  const out: Array<{ word: string; start: number; end: number }> = [];
  let i = 0;
  while (i < cps.length) {
    while (i < cps.length && /\s/.test(cps[i]!)) i += 1;
    if (i >= cps.length) break;
    const start = i;
    while (i < cps.length && !/\s/.test(cps[i]!)) i += 1;
    out.push({ word: cps.slice(start, i).join(""), start, end: i });
  }
  return out;
}

export function buildConllBio(bundle: SorotBundle): BuildExportResult {
  let widenedCount = 0;
  let droppedOverlapCount = 0;
  const blocks: string[] = [];

  for (const item of bundle.items) {
    const text = typeof item.content.text === "string" ? item.content.text : "";
    const tokens = tokenizeWithCodePoints(text);
    const revs = bundle.revisions.filter((r) => r.itemId === item.id);
    const latest = revs[revs.length - 1];
    const spans = (latest?.payload ?? [])
      .filter((p) => p.type === "span")
      .sort((a, b) => (b.end - b.start) - (a.end - a.start)); // longest first

    const tokenTags = tokens.map(() => "O");
    const claimed = tokens.map(() => false);

    for (const sp of spans) {
      const hitIdxs: number[] = [];
      for (let i = 0; i < tokens.length; i += 1) {
        const tok = tokens[i]!;
        if (tok.end > sp.start && tok.start < sp.end) {
          hitIdxs.push(i);
        }
      }
      if (hitIdxs.length === 0) continue;
      if (hitIdxs.some((idx) => claimed[idx])) {
        droppedOverlapCount += 1;
        continue;
      }
      const firstTok = tokens[hitIdxs[0]!]!;
      const lastTok = tokens[hitIdxs[hitIdxs.length - 1]!]!;
      if (firstTok.start < sp.start || lastTok.end > sp.end) {
        widenedCount += 1;
      }
      hitIdxs.forEach((idx, pos) => {
        claimed[idx] = true;
        tokenTags[idx] = `${pos === 0 ? "B" : "I"}-${sp.label}`;
      });
    }

    const lines = tokens.map((tok, i) => `${tok.word}\t${tokenTags[i]}`);
    blocks.push(lines.join("\n"));
  }

  const losses: ExportLoss[] = [];
  if (widenedCount > 0) {
    losses.push({
      kind: "widened_span",
      count: widenedCount,
      message: `${widenedCount} span(s) were widened to whole word boundaries for CoNLL BIO.`
    });
  }
  if (droppedOverlapCount > 0) {
    losses.push({
      kind: "dropped_overlap",
      count: droppedOverlapCount,
      message: `${droppedOverlapCount} shorter overlapping span(s) were dropped for CoNLL BIO.`
    });
  }

  return {
    files: [
      {
        name: "sorot-bio.conll",
        mimeType: "text/plain;charset=utf-8",
        content: blocks.join("\n\n") + (blocks.length ? "\n" : "")
      }
    ],
    losses,
    stats: { neutralizedCells: 0, rowCount: blocks.length }
  };
}
