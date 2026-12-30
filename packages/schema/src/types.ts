import type { BuiltinTemplateId } from "@sorot/template";

export type InferredDataType =
  | "text"
  | "category"
  | "multi_tag"
  | "integer"
  | "number"
  | "boolean"
  | "date"
  | "image"
  | "image_list"
  | "url"
  | "multi_sentence"
  | "conversation"
  | "box"
  | "spans"
  | "tokens"
  | "bio_tags"
  | "nested_json"
  | "audio"
  | "video"
  | "pdf"
  | "medical"
  | "signal"
  | "point_cloud"
  | "empty";

export type InferredRole =
  | "main_text"
  | "pair_text"
  | "image"
  | "conversation"
  | "question"
  | "response_a"
  | "response_b"
  | "legacy_caption"
  | "legacy_answer"
  | "legacy_label"
  | "rater_label"
  | "spans"
  | "entities"
  | "boxes"
  | "span_start"
  | "span_end"
  | "quote"
  | "target_text"
  | "instruction"
  | "transcript"
  | "sample_tag"
  | "rater_name"
  | "id"
  | "split"
  | "width"
  | "height"
  | "notes"
  | "keep"
  | "do_not_import";

export type DatasetLayout =
  | "one_row_per_sample"
  | "one_row_per_answer"
  | "one_row_per_span"
  | "one_col_per_rater";

export type SpanOffsetMode =
  | "unicode_code_point"
  | "utf16"
  | "inclusive_end"
  | "one_based"
  | "unknown";

export type BoxFormatMode = "xywh" | "xyxy" | "cxcywh_norm" | "ambiguous";

export interface InferredColumn {
  column: string;
  dataType: InferredDataType;
  role: InferredRole;
  confidence: number;
  needsCheck: boolean;
  reason: string;
  samples: unknown[];
}

export interface SchemaQuestion {
  code:
    | "empty_file"
    | "ambiguous_date_order"
    | "label_case_variants"
    | "numeric_label_names"
    | "ambiguous_box_format"
    | "target_text_as_draft";
  column?: string;
  message: string;
  options: string[];
  blocking: boolean;
}

export interface SchemaInferenceResult {
  columns: InferredColumn[];
  layout: DatasetLayout;
  suggestedTemplate: BuiltinTemplateId;
  spanOffsetMode: SpanOffsetMode;
  boxFormatMode: BoxFormatMode | null;
  questions: SchemaQuestion[];
  columnFingerprint: string;
  sampledRowCount: number;
}
