import { createLocalBytesSource } from "@sorot/sources";
import { applySchema, inferSchema, type RawRow } from "@sorot/schema";
import type { Item, ImportRecipe, QuarantineRow } from "@sorot/core";

/** Read every row from a local tabular upload (CSV, TSV, JSON, JSONL). */
export async function readAllRowsFromFile(file: File): Promise<RawRow[]> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const src = createLocalBytesSource(file.name, buf);
  const desc = await src.describe();
  const total = desc.rowCount ?? 0;
  const rows: RawRow[] = [];
  if (total > 0) {
    for (let offset = 0; offset < total; offset += 1000) {
      rows.push(...(await src.rows(offset, Math.min(1000, total - offset))));
    }
  } else {
    for (let offset = 0; offset < 1_000_000; offset += 1000) {
      const chunk = await src.rows(offset, 1000);
      rows.push(...chunk);
      if (chunk.length < 1000) break;
    }
  }
  return rows;
}

export type LocalImportResult = {
  items: Item[];
  quarantineRows: QuarantineRow[];
  recipe?: ImportRecipe;
  itemCount: number;
};

/** Apply inferred schema and build items the same way as Data → Add data. */
export function buildLocalImport(
  projectId: string,
  rows: RawRow[],
  hasExistingAnnotations: boolean
): LocalImportResult {
  const inferred = inferSchema(rows);
  const res = applySchema(rows, { projectId, inferred, hasExistingAnnotations });
  return {
    items: res.items,
    quarantineRows: res.quarantineRows,
    recipe: res.recipe,
    itemCount: res.items.length
  };
}

export async function importLocalFileIntoProject(
  projectId: string,
  file: File,
  hasExistingAnnotations: boolean,
  appendItems: (items: Item[], quarantine?: QuarantineRow[], recipe?: ImportRecipe) => Promise<void>
): Promise<LocalImportResult> {
  const rows = await readAllRowsFromFile(file);
  const built = buildLocalImport(projectId, rows, hasExistingAnnotations);
  await appendItems(built.items, built.quarantineRows, built.recipe);
  return built;
}