import type { SorotBundle } from "./sorot-json.js";
import type { BuildExportResult } from "./tabular.js";

export function buildSpacyJsonl(bundle: SorotBundle): BuildExportResult {
  const lines: string[] = [];
  for (const item of bundle.items) {
    const text = typeof item.content.text === "string" ? item.content.text : "";
    const revs = bundle.revisions.filter((r) => r.itemId === item.id);
    const latest = revs[revs.length - 1];
    const spans = (latest?.payload ?? [])
      .filter((p) => p.type === "span")
      .map((s) => ({ start: s.start, end: s.end, label: s.label, token_quote: s.quote }));
    const cats = (latest?.payload ?? [])
      .filter((p) => p.type === "class")
      .reduce<Record<string, number>>((acc, c) => {
        acc[c.label] = 1;
        return acc;
      }, {});
    lines.push(
      JSON.stringify({
        id: item.id,
        text,
        spans,
        cats,
        tags: item.datasetTags,
        position_unit: "unicode_code_point"
      })
    );
  }
  return {
    files: [
      {
        name: "sorot-spacy.jsonl",
        mimeType: "application/x-ndjson",
        content: lines.join("\n") + (lines.length ? "\n" : "")
      }
    ],
    losses: [],
    stats: { neutralizedCells: 0, rowCount: lines.length }
  };
}
