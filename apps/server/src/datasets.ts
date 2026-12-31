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
  claimCursor?: number;
  doubleChecked?: string[];
  testRows?: number;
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

export async function readParquetRows(
  files: FileStorePort,
  key: string,
  size: number,
  start: number,
  count: number,
  rowGroups: RowGroupInfo[] = []
) {
  const file = rangeFile(files, key, size);
  const metadata = await parquetMetadataAsync(file);
  void rowGroups;
  return (await parquetReadObjects({
    file,
    metadata,
    compressors,
    rowStart: start,
    rowEnd: start + count
  })) as Record<string, unknown>[];
}

const GROUP_MAX = 5_000;

/** Rewrites a Parquet file whose row groups are too large to page cheaply. */
export async function rewriteOversizedGroups(files: FileStorePort, key: string, size: number, rowGroups: RowGroupInfo[]) {
  if (!rowGroups.some((group) => group.count > GROUP_MAX)) return { size, rowGroups, rowCount: rowGroups.reduce((n, g) => n + g.count, 0) };
  const { parquetWriteBuffer } = await import("hyparquet-writer");
  const rows = await readParquetRows(files, key, size, 0, rowGroups.reduce((n, g) => n + g.count, 0) || 1_000_000);
  if (rows.length === 0) return { size, rowGroups, rowCount: 0 };
  const columns = Object.keys(rows[0]!);
  const bytes = new Uint8Array(
    parquetWriteBuffer({
      rowGroupSize: GROUP_MAX,
      columnData: columns.map((name) => ({
        name,
        data: rows.map((row) => {
          const value = row[name];
          return value == null ? "" : typeof value === "string" ? value : JSON.stringify(value);
        }),
        type: "STRING" as const
      }))
    })
  );
  await files.put(key, bytes, "application/vnd.apache.parquet");
  const probe = await probeParquet(files, key, bytes.byteLength);
  return { size: bytes.byteLength, rowGroups: probe.rowGroups, rowCount: probe.rowCount };
}

export async function sourceOf(db: DbPort, projectId: string): Promise<StoredSource | null> {
  const row = await db.get<{ data_json: string; claim_cursor?: number }>(
    "SELECT data_json, claim_cursor FROM dataset_sources WHERE project_id = ? ORDER BY created_at DESC LIMIT 1",
    [projectId]
  );
  if (!row) return null;
  const source = parse<StoredSource>(row);
  return { ...source, claimCursor: Number(row.claim_cursor ?? 0) };
}

export interface StoredShard {
  objectKey: string;
  byteSize: number;
  rowCount: number;
  rowGroups: RowGroupInfo[];
  start: number;
}

export async function shardsOf(db: DbPort, sourceId: string): Promise<StoredShard[]> {
  const rows = await db.all<{ object_key: string; byte_size: number; row_count: number; row_groups_json: string }>(
    "SELECT object_key, byte_size, row_count, row_groups_json FROM dataset_files WHERE source_id = ? ORDER BY object_key",
    [sourceId]
  );
  let start = 0;
  return rows.map((row) => {
    const shard = {
      objectKey: row.object_key,
      byteSize: Number(row.byte_size),
      rowCount: Number(row.row_count),
      rowGroups: JSON.parse(row.row_groups_json) as RowGroupInfo[],
      start
    };
    start += shard.rowCount;
    return shard;
  });
}

export async function readSourceRows(db: DbPort, files: FileStorePort, source: StoredSource, start: number, count: number) {
  const shards = await shardsOf(db, source.id);
  if (shards.length <= 1) {
    const shard = shards[0];
    return readParquetRows(files, shard?.objectKey ?? source.objectKey, shard?.byteSize ?? source.byteSize, start, count, shard?.rowGroups ?? []);
  }
  const out: Record<string, unknown>[] = [];
  let remaining = count;
  let cursor = start;
  for (const shard of shards) {
    if (remaining <= 0) break;
    if (cursor >= shard.start + shard.rowCount) continue;
    const local = Math.max(0, cursor - shard.start);
    const take = Math.min(remaining, shard.rowCount - local);
    const rows = await readParquetRows(files, shard.objectKey, shard.byteSize, local, take, shard.rowGroups);
    out.push(...rows);
    remaining -= rows.length;
    cursor += rows.length;
  }
  return out;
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
  const rows = await readSourceRows(db, files, source, rowIndex, 1);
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
  const shards = await shardsOf(db, source.id);
  const covering = shards.flatMap((shard) =>
    shard.rowGroups.filter((group) => group.start + group.count > after - shard.start && group.start < after - shard.start + count)
  );
  void covering;
  const rows = count > 0 ? await readSourceRows(db, files, source, after, count) : [];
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
  await saveSourceFiles(db, source, [{ objectKey: source.objectKey, byteSize: source.byteSize, rowCount: source.rowCount, rowGroups }]);
}

export async function saveSourceFiles(
  db: DbPort,
  source: StoredSource,
  files: Array<{ objectKey: string; byteSize: number; rowCount: number; rowGroups: RowGroupInfo[] }>
): Promise<void> {
  await db.run(
    "INSERT INTO dataset_sources (id, project_id, data_json, created_at, claim_cursor) VALUES (?, ?, ?, ?, 0)",
    [source.id, source.projectId, JSON.stringify(source), source.createdAt]
  );
  for (const file of files) {
    await db.run(
      "INSERT INTO dataset_files (id, source_id, project_id, object_key, byte_size, row_count, row_groups_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [createId(), source.id, source.projectId, file.objectKey, file.byteSize, file.rowCount, JSON.stringify(file.rowGroups)]
    );
  }
}
