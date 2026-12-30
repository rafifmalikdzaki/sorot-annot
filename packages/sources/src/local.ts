import Papa from "papaparse";
import { parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import type { DatasetSource, SourceDescriptor } from "./types.js";

export class NonUtf8EncodingError extends Error {
  constructor(fileName: string) {
    super(
      `File "${fileName}" does not appear to be valid UTF-8. Re-save as UTF-8 CSV/TSV before importing.`
    );
    this.name = "NonUtf8EncodingError";
  }
}

export function decodeUtf8Strict(bytes: Uint8Array, fileName: string): string {
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    return decoder.decode(bytes);
  } catch {
    throw new NonUtf8EncodingError(fileName);
  }
}

function projectColumns(
  rows: readonly Record<string, unknown>[],
  columns?: readonly string[]
): Record<string, unknown>[] {
  if (!columns || columns.length === 0) return [...rows];
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const c of columns) {
      if (c in row) out[c] = row[c];
    }
    return out;
  });
}

export function createInMemoryTextSource(
  fileName: string,
  text: string,
  format?: "csv" | "tsv" | "json" | "jsonl"
): DatasetSource {
  const ext = format ?? inferTextFormat(fileName);
  let rows: Record<string, unknown>[] = [];

  if (ext === "csv" || ext === "tsv") {
    const parsed = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      delimiter: ext === "tsv" ? "\t" : "",
      skipEmptyLines: true,
      dynamicTyping: false
    });
    rows = parsed.data;
  } else if (ext === "jsonl") {
    rows = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  } else {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed)) {
      rows = parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
    } else if (parsed && typeof parsed === "object") {
      rows = [parsed as Record<string, unknown>];
    }
  }

  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const descriptor: SourceDescriptor = {
    kind: "local_file",
    ref: fileName,
    revision: `local:${rows.length}:${columns.length}`,
    columns,
    rowCount: rows.length,
    license: null
  };

  return {
    capabilities: {
      supportsRangeRead: true,
      supportsSearch: true,
      supportsAssets: false,
      offline: true
    },
    async describe() {
      return descriptor;
    },
    async rows(offset, count, cols) {
      return projectColumns(rows.slice(offset, offset + count), cols);
    },
    async asset(ref) {
      return ref;
    }
  };
}

function inferTextFormat(fileName: string): "csv" | "tsv" | "json" | "jsonl" {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".tsv")) return "tsv";
  if (lower.endsWith(".jsonl") || lower.endsWith(".ndjson")) return "jsonl";
  if (lower.endsWith(".json")) return "json";
  return "csv";
}

export function createLocalBytesSource(fileName: string, bytes: Uint8Array): DatasetSource {
  if (fileName.toLowerCase().endsWith(".parquet")) {
    return createParquetBufferSource(fileName, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  }
  const text = decodeUtf8Strict(bytes, fileName);
  return createInMemoryTextSource(fileName, text);
}

export function createParquetBufferSource(fileName: string, buffer: ArrayBuffer): DatasetSource {
  const file = {
    byteLength: buffer.byteLength,
    slice: (start: number, end?: number) => buffer.slice(start, end)
  };

  return {
    capabilities: {
      supportsRangeRead: true,
      supportsSearch: false,
      supportsAssets: false,
      offline: true
    },
    async describe() {
      const meta = await parquetMetadataAsync(file);
      const columns = meta.schema.filter((s) => s.name !== "schema").map((s) => s.name);
      return {
        kind: "local_file",
        ref: fileName,
        revision: `parquet:${buffer.byteLength}:${meta.num_rows.toString()}`,
        columns,
        rowCount: Number(meta.num_rows),
        license: null
      };
    },
    async rows(offset, count, columns) {
      const metadata = await parquetMetadataAsync(file);
      const objects = await parquetReadObjects({
        file,
        metadata,
        compressors,
        rowStart: offset,
        rowEnd: offset + count,
        ...(columns && columns.length > 0 ? { columns: [...columns] } : {})
      });
      return objects as Record<string, unknown>[];
    },
    async asset(ref) {
      return ref;
    }
  };
}
