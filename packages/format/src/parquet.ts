import { parquetWriteBuffer } from "hyparquet-writer";
import type { SorotBundle } from "./sorot-json.js";

export interface ParquetBuildOptions {
  hasImages?: boolean;
}

/**
 * Exports explicit-type Parquet buffer using hyparquet-writer.
 * Block size: 20 rows for image datasets, 500 rows for text datasets.
 */
export function buildParquetBuffer(
  bundle: SorotBundle,
  options: ParquetBuildOptions = {}
): ArrayBuffer {
  const rowGroupSize = options.hasImages ? 20 : 500;
  const itemIds: string[] = [];
  const texts: string[] = [];
  const labels: string[] = [];
  const quotes: string[] = [];
  const starts: number[] = [];
  const ends: number[] = [];
  const labelVersions: number[] = [];
  const guidelineVersions: number[] = [];

  for (const item of bundle.items) {
    const text = typeof item.content.text === "string" ? item.content.text : "";
    const revs = bundle.revisions.filter((r) => r.itemId === item.id);
    const latest = revs[revs.length - 1];
    const emitted = (latest?.payload ?? []).filter((p) => p.type === "span" || p.type === "class");

    if (emitted.length === 0) {
      itemIds.push(item.id);
      texts.push(text);
      labels.push("");
      quotes.push("");
      starts.push(-1);
      ends.push(-1);
      labelVersions.push(latest?.labelSetVersion ?? bundle.project.activeLabelSetVersion);
      guidelineVersions.push(latest?.guidelineVersion ?? bundle.project.activeGuidelineVersion);
      continue;
    }

    for (const p of emitted) {
      itemIds.push(item.id);
      texts.push(text);
      labels.push(p.label);
      quotes.push(p.type === "span" ? p.quote : "");
      starts.push(p.type === "span" ? p.start : -1);
      ends.push(p.type === "span" ? p.end : -1);
      labelVersions.push(latest?.labelSetVersion ?? bundle.project.activeLabelSetVersion);
      guidelineVersions.push(latest?.guidelineVersion ?? bundle.project.activeGuidelineVersion);
    }
  }

  return parquetWriteBuffer({
    rowGroupSize,
    columnData: [
      { name: "item_id", data: itemIds, type: "STRING" },
      { name: "text", data: texts, type: "STRING" },
      { name: "label", data: labels, type: "STRING" },
      { name: "quote", data: quotes, type: "STRING" },
      { name: "start", data: starts, type: "INT32" },
      { name: "end", data: ends, type: "INT32" },
      { name: "label_version", data: labelVersions, type: "INT32" },
      { name: "guideline_version", data: guidelineVersions, type: "INT32" }
    ]
  });
}
