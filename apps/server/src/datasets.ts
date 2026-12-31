import { createHash } from "node:crypto";
import { parquetMetadataAsync, parquetReadObjects, parquetSchema } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { createId, type DatasetSource, type Item } from "@sorot/core";
import type { DbPort } from "./db/port.js";
import type { FileStorePort } from "./files/port.js";

export const COPY_MAX_BYTES = 50 * 1024 * 1024;
export const COPY_MAX_ROWS = 20_000;

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export interface ColumnMap {
  text: string;
  externalId?: string;
}

export interface StoredSource extends DatasetSource {
  objectKey: string;
  rowCount: number;
  byteSize: number;
  columnsMap: ColumnMap;
  searchReady: boolean;
}

export interface RowGroupInfo {
  start: number;
  count: number;
}

const parse = <T>(row: { data_json: string }) => JSON.parse(row.data_json) as T;

export function datasetKey(projectId: string, sourceId: string): string {
  return `d_${projectId}/${sourceId}.parquet`;
}

/** Stable item id for a source row, so browse and assign name the same row. */
export function rowItemId(sourceId: string, rowIndex: number): string {
  const hash = createHash("sha256").update(`${sourceId}:${rowIndex}`).digest();
  let out = "";
  for (let i = 0; i < 26; i += 1) out += ALPHABET[hash[i]! % 32];
  return out;
}

function rangeFile(files: FileStorePort, key: string, size: number) {
  return {
    byteLength: size,
    async slice(start: number, end?: number): Promise<ArrayBuffer> {
      const stop = (end ?? size) - 1;
      const got = await files.get(key, { start, end: stop });
      if (!got) throw new Error("dataset_missing");
      return got.data.buffer.slice(got.data.byteOffset, got.data.byteOffset + got.data.byteLength) as ArrayBuffer;
    }
  };
}

export async function probeParquet(files: FileStorePort, key: string, size: number) {
  const file = rangeFile(files, key, size);
  const metadata = await parquetMetadataAsync(file);
  const schema = parquetSchema(metadata);
  const columns = schema.children.map((child) => child.element.name);
  const rowGroups: RowGroupInfo[] = [];
  let start = 0;
  for (const group of metadata.row_groups) {
    const count = Number(group.num_rows);
    rowGroups.push({ start, count });
    start += count;
  }
  const preview = (await parquetReadObjects({
    file,
    metadata,
    compressors,
    rowStart: 0,
    rowEnd: Math.min(100, Number(metadata.num_rows))
  })) as Record<string, unknown>[];
  return { rowCount: Number(metadata.num_rows), columns, rowGroups, preview };
}

export async function readParquetRows(files: FileStorePort, key: string, size: number, start: number, count: number) {
  const file = rangeFile(files, key, size);
  const metadata = await parquetMetadataAsync(file);
  return (await parquetReadObjects({
    file,
    metadata,
    compressors,
    rowStart: start,
    rowEnd: start + count
  })) as Record<string, unknown>[];
}

export async function sourceOf(db: DbPort, projectId: string): Promise<StoredSource | null> {
  const row = await db.get<{ data_json: string }>(
    "SELECT data_json FROM dataset_sources WHERE project_id = ? ORDER BY created_at DESC LIMIT 1",
    [projectId]
  );
  return row ? parse<StoredSource>(row) : null;
}

function textOf(row: Record<string, unknown>, map: ColumnMap): string {
  const value = row[map.text];
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

export function itemFromRow(projectId: string, source: StoredSource, rowIndex: number, row: Record<string, unknown>): Item {
  const text = textOf(row, source.columnsMap);
  const external = source.columnsMap.externalId ? row[source.columnsMap.externalId] : null;
  const content = { ...row, text };
  return {
    id: rowItemId(source.id, rowIndex),
    projectId,
    externalId: external == null ? null : String(external),
    content,
    hash: `sha256:${createHash("sha256").update(JSON.stringify(content)).digest("hex")}`,
    batch: source.split ?? "default",
    group: null,
    page: null,
    sourceRef: { sourceId: source.id, revision: source.revision, rowIndex, split: source.split ?? undefined },
    datasetTags: {},
    inAgreementSet: true,
    createdAt: source.createdAt
  };
}

/** Writes the item row the first time someone is given it or opens it for review. */
export async function materializeRow(
  db: DbPort,
  files: FileStorePort,
  projectId: string,
  source: StoredSource,
  rowIndex: number
): Promise<Item> {
  const id = rowItemId(source.id, rowIndex);
  const existing = await db.get<{ data_json: string }>("SELECT data_json FROM items WHERE id = ?", [id]);
  if (existing) return parse<Item>(existing);
  const rows = await readParquetRows(files, source.objectKey, source.byteSize, rowIndex, 1);
  const row = rows[0];
  if (!row) throw new Error("row_missing");
  const item = itemFromRow(projectId, source, rowIndex, row);
  const search = `${item.externalId ?? ""} ${typeof item.content.text === "string" ? item.content.text : ""}`.toLowerCase();
  await db.run(
    `INSERT INTO items (id, project_id, external_id, position, slots, split, search_text, row_state, data_json)
     VALUES (?, ?, ?, ?, 1, ?, ?, 'open', ?)
     ON CONFLICT (id) DO NOTHING`,
    [item.id, projectId, item.externalId, rowIndex, item.batch, search, JSON.stringify(item)]
  );
  return item;
}

export async function pageFromSource(
  db: DbPort,
  files: FileStorePort,
  projectId: string,
  source: StoredSource,
  after: number,
  limit: number
): Promise<{ items: Item[]; positions: number[]; total: number }> {
  const count = Math.min(limit, Math.max(0, source.rowCount - after));
  const rows = count > 0 ? await readParquetRows(files, source.objectKey, source.byteSize, after, count) : [];
  const items: Item[] = [];
  const positions: number[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const rowIndex = after + i;
    const id = rowItemId(source.id, rowIndex);
    const stored = await db.get<{ data_json: string }>("SELECT data_json FROM items WHERE id = ?", [id]);
    items.push(stored ? parse<Item>(stored) : itemFromRow(projectId, source, rowIndex, rows[i]!));
    positions.push(rowIndex);
  }
  return { items, positions, total: source.rowCount };
}

export async function saveSource(db: DbPort, source: StoredSource, rowGroups: RowGroupInfo[]): Promise<void> {
  await db.run(
    "INSERT INTO dataset_sources (id, project_id, data_json, created_at) VALUES (?, ?, ?, ?)",
    [source.id, source.projectId, JSON.stringify(source), source.createdAt]
  );
  await db.run(
    "INSERT INTO dataset_files (id, source_id, project_id, object_key, byte_size, row_count, row_groups_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [createId(), source.id, source.projectId, source.objectKey, source.byteSize, source.rowCount, JSON.stringify(rowGroups)]
  );
}
