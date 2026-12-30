import { answerTags, itemTags, type SampleFieldRevision } from "@sorot/core";
import type { SorotBundle } from "./sorot-json.js";

export type TabularFormat = "csv" | "csv_excel" | "tsv" | "json" | "jsonl";
export type ExportScope = "final" | "annotations" | "reviews" | "agreement";

export interface ExportOptions {
  format: TabularFormat;
  scope: ExportScope;
  anonymize?: boolean;
}

export interface ExportFile {
  name: string;
  mimeType: string;
  content: string;
}

export interface ExportLoss {
  kind: string;
  count: number;
  message: string;
}

export interface BuildExportResult {
  files: ExportFile[];
  losses: ExportLoss[];
  stats: {
    neutralizedCells: number;
    rowCount: number;
  };
}

const EXCEL_FORMULA_PREFIX = /^[=+\-@]/;

function formatCell(
  raw: string,
  delimiter: string,
  neutralizeExcel: boolean,
  counter: { neutralized: number }
): string {
  let value = raw;
  if (neutralizeExcel && EXCEL_FORMULA_PREFIX.test(value)) {
    value = `'${value}`;
    counter.neutralized += 1;
  }
  const needsQuote =
    value.includes(delimiter) ||
    value.includes('"') ||
    value.includes("\n") ||
    value.includes("\r") ||
    value.includes("\t") ||
    /^\s|\s$/.test(value);

  if (!needsQuote) return value;
  return `"${value.replaceAll('"', '""')}"`;
}

function tagValueToString(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (Array.isArray(val)) return val.map(String).join("|");
  return String(val);
}

export function buildExport(
  bundle: SorotBundle,
  options: ExportOptions
): BuildExportResult {
  const anonymize = options.anonymize ?? true;
  const losses: ExportLoss[] = [];
  const counter = { neutralized: 0 };

  const actorMap = new Map<string, string>();
  let annIdx = 0;
  const maskActor = (actorId: string): string => {
    if (!anonymize) return actorId;
    let alias = actorMap.get(actorId);
    if (!alias) {
      annIdx += 1;
      alias = `A${annIdx}`;
      actorMap.set(actorId, alias);
    }
    return alias;
  };

  // Tags from the data, from organizers and from each person's answer
  const fields = bundle.labelSetVersions.at(-1)?.sampleFields ?? [];
  const setByOrganizers = new Map<string, SampleFieldRevision[]>();
  for (const r of bundle.sampleFieldRevisions) {
    setByOrganizers.set(r.itemId, [...(setByOrganizers.get(r.itemId) ?? []), r]);
  }
  const tagsOf = new Map(bundle.items.map((item) => [item.id, itemTags(item, fields, setByOrganizers.get(item.id) ?? [])]));
  const tagKeys = new Set<string>();
  for (const tags of tagsOf.values()) for (const k of Object.keys(tags)) tagKeys.add(k);
  for (const rev of bundle.revisions) for (const k of Object.keys(answerTags(rev.payload, fields))) tagKeys.add(k);
  const sortedTagKeys = [...tagKeys].sort();

  const revisionsByItem = new Map<string, typeof bundle.revisions>();
  for (const rev of bundle.revisions) {
    const arr = revisionsByItem.get(rev.itemId) ?? [];
    arr.push(rev);
    revisionsByItem.set(rev.itemId, arr);
  }

  interface RowRecord {
    item_id: string;
    annotator?: string;
    label: string;
    quote: string;
    start: string;
    end: string;
    text: string;
    label_version: string;
    guideline_version: string;
    notes: string;
    tags: Record<string, unknown>;
  }

  const rows: RowRecord[] = [];
  for (const item of bundle.items) {
    const itemText = typeof item.content.text === "string" ? item.content.text : "";
    const revs = revisionsByItem.get(item.id) ?? [];

    if (revs.length === 0) {
      const emptyRow: RowRecord = {
        item_id: item.id,
        label: "",
        quote: "",
        start: "",
        end: "",
        text: itemText,
        label_version: String(bundle.project.activeLabelSetVersion),
        guideline_version: String(bundle.project.activeGuidelineVersion),
        notes: "",
        tags: tagsOf.get(item.id)!
      };
      if (options.scope === "annotations") {
        emptyRow.annotator = "";
      }
      rows.push(emptyRow);
      continue;
    }

    for (const rev of revs) {
      const emittedPayloads = rev.payload.filter(
        (p) => p.type === "span" || p.type === "class"
      );
      if (emittedPayloads.length === 0) {
        const emptyRow: RowRecord = {
          item_id: item.id,
          label: "",
          quote: "",
          start: "",
          end: "",
          text: itemText,
          label_version: String(rev.labelSetVersion),
          guideline_version: String(rev.guidelineVersion),
          notes: "",
          tags: { ...tagsOf.get(item.id), ...answerTags(rev.payload, fields) }
        };
        if (options.scope === "annotations") {
          emptyRow.annotator = maskActor(rev.actorId);
        }
        rows.push(emptyRow);
        continue;
      }

      for (const p of emittedPayloads) {
        const row: RowRecord = {
          item_id: item.id,
          label: p.label,
          quote: p.type === "span" ? p.quote : "",
          start: p.type === "span" ? String(p.start) : "",
          end: p.type === "span" ? String(p.end) : "",
          text: itemText,
          label_version: String(rev.labelSetVersion),
          guideline_version: String(rev.guidelineVersion),
          notes: "",
          tags: { ...tagsOf.get(item.id), ...answerTags(rev.payload, fields) }
        };
        if (options.scope === "annotations") {
          row.annotator = maskActor(rev.actorId);
        }
        rows.push(row);
      }
    }
  }

  if (options.format === "json") {
    const content = JSON.stringify(
      {
        format_version: bundle.format_version,
        position_unit: bundle.position_unit,
        scope: options.scope,
        rows
      },
      null,
      2
    );
    return {
      files: [{ name: `sorot-${options.scope}.json`, mimeType: "application/json", content }],
      losses,
      stats: { neutralizedCells: 0, rowCount: rows.length }
    };
  }

  if (options.format === "jsonl") {
    const content = rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : "");
    return {
      files: [
        {
          name: `sorot-${options.scope}.jsonl`,
          mimeType: "application/x-ndjson",
          content
        }
      ],
      losses,
      stats: { neutralizedCells: 0, rowCount: rows.length }
    };
  }

  const isExcel = options.format === "csv_excel";
  const isTsv = options.format === "tsv";
  const delimiter = isExcel ? ";" : isTsv ? "\t" : ",";
  const newline = isTsv ? "\n" : "\r\n";

  const headers = [
    "item_id",
    ...(options.scope === "annotations" ? ["annotator"] : []),
    "label",
    "quote",
    "start",
    "end",
    "text",
    "label_version",
    "guideline_version",
    "notes",
    ...sortedTagKeys.map((k) => `tag_${k}`)
  ];

  const lines: string[] = [
    headers.map((h) => formatCell(h, delimiter, false, counter)).join(delimiter)
  ];

  for (const r of rows) {
    const cols: string[] = [
      r.item_id,
      ...(options.scope === "annotations" ? [r.annotator ?? ""] : []),
      r.label,
      r.quote,
      r.start,
      r.end,
      r.text,
      r.label_version,
      r.guideline_version,
      r.notes,
      ...sortedTagKeys.map((k) => tagValueToString(r.tags[k]))
    ];
    lines.push(
      cols.map((c) => formatCell(c, delimiter, isExcel, counter)).join(delimiter)
    );
  }

  const body = lines.join(newline) + newline;
  const content = isExcel ? `\uFEFF${body}` : body;
  const ext = isTsv ? "tsv" : "csv";

  return {
    files: [
      {
        name: `sorot-${options.scope}.${ext}`,
        mimeType: isTsv ? "text/tab-separated-values" : "text/csv",
        content
      }
    ],
    losses,
    stats: {
      neutralizedCells: counter.neutralized,
      rowCount: rows.length
    }
  };
}
