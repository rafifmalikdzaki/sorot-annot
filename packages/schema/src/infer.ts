import { extractQuote } from "@sorot/core";
import type { BuiltinTemplateId } from "@sorot/template";
import type {
  BoxFormatMode,
  DatasetLayout,
  InferredColumn,
  InferredDataType,
  InferredRole,
  SchemaInferenceResult,
  SchemaQuestion,
  SpanOffsetMode
} from "./types.js";

export type RawRow = Record<string, unknown>;

const PII_COLUMN_RE =
  /^(email|e_mail|mail|no_?hp|hp|phone|telp|telepon|whatsapp|wa|nim|nik|ktp|nama|name|full_?name|alamat|address)$/i;
const ID_COLUMN_RE = /^(id|item_id|row_id|sample_id|doc_id|uid)$/i;
const SPLIT_COLUMN_RE = /^(split|subset|fold|partition)$/i;
const RATER_COL_RE = /^(annotator|rater|penilai|labeler|coder)[_\-\s]?\d+$/i;

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|tiff?)$/i;
const AUDIO_EXT_RE = /\.(wav|mp3|flac|ogg|m4a)$/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|mkv)$/i;
const PDF_EXT_RE = /\.pdf$/i;
const MEDICAL_EXT_RE = /\.(nii|nii\.gz|dcm|dicom)$/i;
const SIGNAL_EXT_RE = /\.(edf|hea|dat)$/i;
const CLOUD_EXT_RE = /\.(pcd|ply|las|laz)$/i;

const SLASH_DATE_RE = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(T.*)?$/;
const LEADING_ZERO_NUM_RE = /^0\d+$/;
const INT_RE = /^-?[1-9]\d*$|^0$/;
const DECIMAL_RE = /^-?\d+[.,]\d+$/;
const BOOL_RE = /^(true|false|yes|no|ya|tidak)$/i;
const URL_RE = /^https?:\/\/\S+$/i;

/** Mulberry32 deterministic PRNG */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function sampleRowsDeterministically(
  rows: readonly RawRow[],
  limit = 2000,
  seed = 42
): RawRow[] {
  if (rows.length <= limit) return [...rows];
  const quarter = Math.floor(limit / 4);
  const picked = new Set<number>();
  const add = (idx: number) => {
    if (idx >= 0 && idx < rows.length) picked.add(idx);
  };

  // Head
  for (let i = 0; i < quarter; i += 1) add(i);
  // Middle
  const midStart = Math.max(0, Math.floor(rows.length / 2) - Math.floor(quarter / 2));
  for (let i = 0; i < quarter; i += 1) add(midStart + i);
  // Tail
  for (let i = rows.length - quarter; i < rows.length; i += 1) add(i);
  // Seeded random
  const rand = mulberry32(seed);
  while (picked.size < limit) {
    add(Math.floor(rand() * rows.length));
  }

  return [...picked]
    .sort((a, b) => a - b)
    .map((idx) => rows[idx]!);
}

export function computeColumnFingerprint(columns: readonly string[]): string {
  return [...columns].sort().join("|");
}

function tryParseBox(v: unknown): [number, number, number, number] | null {
  let arr: unknown = v;
  if (typeof v === "string" && v.trim().startsWith("[")) {
    try {
      arr = JSON.parse(v);
    } catch {
      return null;
    }
  }
  if (
    Array.isArray(arr) &&
    arr.length === 4 &&
    arr.every((n) => typeof n === "number" && Number.isFinite(n))
  ) {
    return arr as [number, number, number, number];
  }
  return null;
}

function inferColumnType(values: unknown[]): {
  dataType: InferredDataType;
  confidence: number;
  reason: string;
  ambiguousDate: boolean;
} {
  const nonEmpty = values.filter(
    (v) => v !== null && v !== undefined && !(typeof v === "string" && v.trim() === "")
  );
  if (nonEmpty.length === 0) {
    return { dataType: "empty", confidence: 1, reason: "All sampled values are empty", ambiguousDate: false };
  }

  const strings = nonEmpty.map((v) => (typeof v === "string" ? v.trim() : String(v)));

  if (nonEmpty.every((v) => tryParseBox(v) !== null)) {
    return { dataType: "box", confidence: 0.9, reason: "Values are 4-number box arrays", ambiguousDate: false };
  }

  if (strings.every((s) => IMAGE_EXT_RE.test(s))) {
    return { dataType: "image", confidence: 0.92, reason: "Values end with image file extensions", ambiguousDate: false };
  }
  if (strings.every((s) => AUDIO_EXT_RE.test(s))) {
    return { dataType: "audio", confidence: 0.92, reason: "Values end with audio file extensions", ambiguousDate: false };
  }
  if (strings.every((s) => VIDEO_EXT_RE.test(s))) {
    return { dataType: "video", confidence: 0.92, reason: "Values end with video file extensions", ambiguousDate: false };
  }
  if (strings.every((s) => PDF_EXT_RE.test(s))) {
    return { dataType: "pdf", confidence: 0.92, reason: "Values end with .pdf extension", ambiguousDate: false };
  }
  if (strings.every((s) => MEDICAL_EXT_RE.test(s))) {
    return { dataType: "medical", confidence: 0.9, reason: "Values end with medical volume extensions", ambiguousDate: false };
  }
  if (strings.every((s) => SIGNAL_EXT_RE.test(s))) {
    return { dataType: "signal", confidence: 0.9, reason: "Values end with biosignal extensions", ambiguousDate: false };
  }
  if (strings.every((s) => CLOUD_EXT_RE.test(s))) {
    return { dataType: "point_cloud", confidence: 0.9, reason: "Values end with 3D point cloud extensions", ambiguousDate: false };
  }
  if (strings.every((s) => URL_RE.test(s))) {
    return { dataType: "url", confidence: 0.9, reason: "Values are HTTP(S) URLs", ambiguousDate: false };
  }

  // Leading-zero numbers stay text (e.g. "00123", phone numbers, postal codes)
  if (nonEmpty.some((v) => typeof v === "string" && LEADING_ZERO_NUM_RE.test(v.trim()))) {
    return {
      dataType: "text",
      confidence: 0.95,
      reason: "Leading-zero numeric strings are preserved as text",
      ambiguousDate: false
    };
  }

  if (strings.every((s) => BOOL_RE.test(s))) {
    return { dataType: "boolean", confidence: 0.95, reason: "Values match boolean literals", ambiguousDate: false };
  }

  if (strings.every((s) => INT_RE.test(s))) {
    return { dataType: "integer", confidence: 0.95, reason: "All values are integers", ambiguousDate: false };
  }

  if (strings.every((s) => INT_RE.test(s) || DECIMAL_RE.test(s))) {
    return {
      dataType: "number",
      confidence: 0.92,
      reason: "Numeric values (including decimal comma)",
      ambiguousDate: false
    };
  }

  // Dates & DD/MM vs MM/DD ambiguity
  if (strings.every((s) => ISO_DATE_RE.test(s) || SLASH_DATE_RE.test(s))) {
    let hasSlash = false;
    let unambiguous = false;
    for (const s of strings) {
      const m = SLASH_DATE_RE.exec(s);
      if (m) {
        hasSlash = true;
        const a = Number(m[1]);
        const b = Number(m[2]);
        if (a > 12 || b > 12) unambiguous = true;
      }
    }
    return {
      dataType: "date",
      confidence: hasSlash && !unambiguous ? 0.65 : 0.92,
      reason: hasSlash && !unambiguous ? "Slash date order (DD/MM vs MM/DD) is ambiguous" : "Date values",
      ambiguousDate: hasSlash && !unambiguous
    };
  }

  const avgLen = strings.reduce((acc, s) => acc + s.length, 0) / strings.length;
  const unique = new Set(strings);
  const hasRepetition = strings.length >= 3 && unique.size <= Math.floor(strings.length * 0.5);
  if (hasRepetition && unique.size <= 20 && avgLen < 30) {
    return { dataType: "category", confidence: 0.8, reason: "Low-cardinality repeated short strings", ambiguousDate: false };
  }

  return { dataType: "text", confidence: 0.85, reason: "Free-form text values", ambiguousDate: false };
}

function detectSpanOffsetMode(rows: readonly RawRow[]): SpanOffsetMode {
  let utf16Hits = 0;
  let cpHits = 0;
  let inclusiveHits = 0;
  let oneBasedHits = 0;

  for (const row of rows) {
    const text = typeof row.text === "string" ? row.text : null;
    const quote = typeof row.quote === "string" ? row.quote : null;
    const start = typeof row.start === "number" ? row.start : Number(row.start);
    const end = typeof row.end === "number" ? row.end : Number(row.end);
    if (!text || !quote || !Number.isInteger(start) || !Number.isInteger(end)) continue;

    if (extractQuote(text, start, end) === quote) cpHits += 1;
    if (text.slice(start, end) === quote && extractQuote(text, start, end) !== quote) utf16Hits += 1;
    if (extractQuote(text, start, end + 1) === quote) inclusiveHits += 1;
    if (start >= 1 && extractQuote(text, start - 1, end - 1) === quote) oneBasedHits += 1;
  }

  if (utf16Hits > 0 && cpHits === 0) return "utf16";
  if (cpHits > 0) return "unicode_code_point";
  if (inclusiveHits > 0) return "inclusive_end";
  if (oneBasedHits > 0) return "one_based";
  return "unknown";
}

function detectBoxFormat(rows: readonly RawRow[], boxCol: string): BoxFormatMode {
  let couldBeXywh = true;
  let couldBeXyxy = true;
  let allNorm = true;

  for (const row of rows) {
    const box = tryParseBox(row[boxCol]);
    if (!box) continue;
    const [a, b, c, d] = box;
    const width = typeof row.width === "number" ? row.width : undefined;
    const height = typeof row.height === "number" ? row.height : undefined;

    if (a > 1 || b > 1 || c > 1 || d > 1) allNorm = false;
    if (c <= a || d <= b) couldBeXyxy = false;
    if (width !== undefined && a + c > width + 1) couldBeXywh = false;
    if (height !== undefined && b + d > height + 1) couldBeXywh = false;
  }

  if (allNorm) return "cxcywh_norm";
  if (couldBeXywh && couldBeXyxy) return "ambiguous";
  if (couldBeXyxy) return "xyxy";
  return "xywh";
}

export function inferSchema(
  rows: readonly RawRow[],
  options: { seed?: number; sampleLimit?: number } = {}
): SchemaInferenceResult {
  const sample = sampleRowsDeterministically(
    rows,
    options.sampleLimit ?? 2000,
    options.seed ?? 42
  );

  if (sample.length === 0) {
    return {
      columns: [],
      layout: "one_row_per_sample",
      suggestedTemplate: "sentiment",
      spanOffsetMode: "unknown",
      boxFormatMode: null,
      questions: [
        {
          code: "empty_file",
          message: "Dataset has no rows to infer a schema from.",
          options: [],
          blocking: true
        }
      ],
      columnFingerprint: "",
      sampledRowCount: 0
    };
  }

  const colNames = [...new Set(sample.flatMap((r) => Object.keys(r)))];
  const questions: SchemaQuestion[] = [];
  const columns: InferredColumn[] = [];
  let hasMainText = false;
  let raterColumnCount = 0;
  let boxColName: string | null = null;

  for (const col of colNames) {
    const vals = sample.map((r) => r[col]);
    const typed = inferColumnType(vals);
    const lower = col.toLowerCase();

    let role: InferredRole = "keep";
    let confidence = typed.confidence;
    let reason = typed.reason;

    if (PII_COLUMN_RE.test(col)) {
      role = "do_not_import";
      confidence = 0.98;
      reason = "Detected personal identifier (PII); excluded by default";
    } else if (ID_COLUMN_RE.test(col)) {
      role = "id";
      confidence = 0.95;
    } else if (SPLIT_COLUMN_RE.test(col)) {
      role = "split";
      confidence = 0.9;
    } else if (lower === "width" && typed.dataType === "integer") {
      role = "width";
    } else if (lower === "height" && typed.dataType === "integer") {
      role = "height";
    } else if (RATER_COL_RE.test(col)) {
      role = "rater_label";
      raterColumnCount += 1;
      confidence = 0.9;
      reason = "Matches multi-rater column naming";
    } else if (lower === "start" && typed.dataType === "integer") {
      role = "span_start";
    } else if (lower === "end" && typed.dataType === "integer") {
      role = "span_end";
    } else if (lower === "quote") {
      role = "quote";
    } else if (typed.dataType === "box" || lower === "bbox" || lower === "boxes") {
      role = "boxes";
      boxColName = col;
    } else if (typed.dataType === "image" || lower === "image" || lower === "img") {
      role = "image";
    } else if (lower === "label" || lower === "labels" || lower === "class") {
      role = "legacy_label";
      reason = "Existing dataset label (hidden by default)";
    } else if (
      !hasMainText &&
      typed.dataType === "text" &&
      (/^(text|teks|content|komentar|kalimat|sentence|body|review)$/i.test(col) ||
        !PII_COLUMN_RE.test(col))
    ) {
      role = "main_text";
      hasMainText = true;
      reason = "Primary text content column";
    } else if (typed.dataType === "category" || typed.dataType === "date") {
      role = "sample_tag";
    }

    if (typed.ambiguousDate) {
      questions.push({
        code: "ambiguous_date_order",
        column: col,
        message: `Column "${col}" contains ambiguous dates like 03/04. Choose DD/MM or MM/DD.`,
        options: ["DD/MM", "MM/DD"],
        blocking: true
      });
    }

    // Check case-only label variants and numeric labels
    if (role === "legacy_label" || role === "rater_label") {
      const strs = vals.filter((v): v is string => typeof v === "string" && v.trim() !== "");
      const distinctExact = new Set(strs);
      const distinctLower = new Set(strs.map((s) => s.toLowerCase()));
      if (distinctExact.size > distinctLower.size) {
        questions.push({
          code: "label_case_variants",
          column: col,
          message: `Column "${col}" has labels differing only by letter case.`,
          options: ["normalize_lowercase", "keep_distinct"],
          blocking: false
        });
      }
      if (typed.dataType === "integer") {
        questions.push({
          code: "numeric_label_names",
          column: col,
          message: `Column "${col}" uses numeric labels; provide human-readable names.`,
          options: [...new Set(vals.map(String))],
          blocking: true
        });
      }
    }

    columns.push({
      column: col,
      dataType: typed.dataType,
      role,
      confidence,
      needsCheck: confidence < 0.7,
      reason,
      samples: vals.slice(0, 5)
    });
  }

  let layout: DatasetLayout = "one_row_per_sample";
  if (raterColumnCount >= 2) {
    layout = "one_col_per_rater";
  } else if (
    columns.some((c) => c.role === "span_start") &&
    columns.some((c) => c.role === "span_end")
  ) {
    layout = "one_row_per_span";
  }

  const spanOffsetMode = detectSpanOffsetMode(sample);
  let boxFormatMode: BoxFormatMode | null = null;
  if (boxColName) {
    boxFormatMode = detectBoxFormat(sample, boxColName);
    if (boxFormatMode === "ambiguous") {
      questions.push({
        code: "ambiguous_box_format",
        column: boxColName,
        message: `Bounding box column "${boxColName}" could be xywh or xyxy. Please confirm.`,
        options: ["xywh", "xyxy"],
        blocking: true
      });
    }
  }

  let suggestedTemplate: BuiltinTemplateId = "sentiment";
  if (boxColName) suggestedTemplate = "object_boxes";
  else if (columns.some((c) => c.dataType === "image")) suggestedTemplate = "caption";
  else if (columns.some((c) => c.dataType === "audio")) suggestedTemplate = "audio_transcript";
  else if (columns.some((c) => c.dataType === "video")) suggestedTemplate = "video_tracks";
  else if (columns.some((c) => c.dataType === "pdf")) suggestedTemplate = "pdf_doc";
  else if (columns.some((c) => c.dataType === "medical")) suggestedTemplate = "medical_slices";
  else if (columns.some((c) => c.dataType === "point_cloud")) suggestedTemplate = "point_cloud";
  else if (layout === "one_row_per_span") suggestedTemplate = "highlight";

  return {
    columns,
    layout,
    suggestedTemplate,
    spanOffsetMode,
    boxFormatMode,
    questions,
    columnFingerprint: computeColumnFingerprint(colNames),
    sampledRowCount: sample.length
  };
}
