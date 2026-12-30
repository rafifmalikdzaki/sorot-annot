import {
  createId,
  type ImportRecipe,
  type Item,
  type QuarantineRow
} from "@sorot/core";
import { computeColumnFingerprint, type RawRow } from "./infer.js";
import type { SchemaInferenceResult } from "./types.js";

export interface ApplySchemaOptions {
  projectId: string;
  inferred: SchemaInferenceResult;
  recipeVersion?: number;
  hasExistingAnnotations?: boolean;
  previousContentColumn?: string;
  now?: string;
}

export interface ApplySchemaResult {
  items: Item[];
  quarantineRows: QuarantineRow[];
  recipe: ImportRecipe;
  failureRate: number;
  requiresConfirmation: boolean;
}

function simpleHash(input: string): string {
  // Deterministic FNV-1a 64-bit-like hex hash (sync, zero-dependency, browser+node safe)
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fnv:${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export function applySchema(
  rows: readonly RawRow[],
  options: ApplySchemaOptions
): ApplySchemaResult {
  const now = options.now ?? new Date().toISOString();
  const mainCol = options.inferred.columns.find(
    (c) => c.role === "main_text" || c.role === "image"
  )?.column;

  if (
    options.hasExistingAnnotations &&
    options.previousContentColumn &&
    mainCol &&
    mainCol !== options.previousContentColumn
  ) {
    throw new Error(
      `Cannot change annotated content column from "${options.previousContentColumn}" to "${mainCol}" after annotations exist. Please create a new project instead.`
    );
  }

  const idCol = options.inferred.columns.find((c) => c.role === "id")?.column;
  const tagCols = options.inferred.columns
    .filter((c) => c.role === "sample_tag")
    .map((c) => c.column);

  const items: Item[] = [];
  const quarantineRows: QuarantineRow[] = [];
  const seenExternalIds = new Set<string>();

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const extId =
      idCol && row[idCol] !== undefined && row[idCol] !== null && String(row[idCol]).trim() !== ""
        ? String(row[idCol]).trim()
        : null;

    if (extId && seenExternalIds.has(extId)) {
      quarantineRows.push({
        id: createId(),
        projectId: options.projectId,
        rowIndex: i,
        raw: row,
        reason: `Duplicate external ID "${extId}"`,
        resolved: false,
        createdAt: now
      });
      continue;
    }

    const mainVal = mainCol ? row[mainCol] : undefined;
    if (
      mainCol &&
      (mainVal === undefined ||
        mainVal === null ||
        (typeof mainVal === "string" && mainVal.trim() === ""))
    ) {
      quarantineRows.push({
        id: createId(),
        projectId: options.projectId,
        rowIndex: i,
        raw: row,
        reason: `Missing required content in column "${mainCol}"`,
        resolved: false,
        createdAt: now
      });
      continue;
    }

    if (extId) seenExternalIds.add(extId);

    const content: Record<string, unknown> = {};
    if (mainCol) {
      content.text = mainVal;
    }

    const datasetTags: Record<string, string | number | string[] | null> = {};
    for (const tCol of tagCols) {
      const v = row[tCol];
      if (v === undefined || v === null) {
        datasetTags[tCol] = null;
      } else if (typeof v === "string" || typeof v === "number") {
        datasetTags[tCol] = v;
      } else {
        datasetTags[tCol] = String(v);
      }
    }

    items.push({
      id: createId(),
      projectId: options.projectId,
      externalId: extId,
      content,
      hash: simpleHash(JSON.stringify(content)),
      batch: "default",
      group: null,
      page: null,
      sourceRef: null,
      datasetTags,
      inAgreementSet: true,
      createdAt: now
    });
  }

  const recipe: ImportRecipe = {
    id: createId(),
    projectId: options.projectId,
    version: options.recipeVersion ?? 1,
    columnFingerprint: options.inferred.columnFingerprint,
    fields: options.inferred.columns.map((c) => ({
      column: c.column,
      dataType: c.dataType,
      role: c.role,
      options: {}
    })),
    design: options.inferred.suggestedTemplate,
    createdAt: now
  };

  const failureRate = rows.length === 0 ? 0 : quarantineRows.length / rows.length;
  return {
    items,
    quarantineRows,
    recipe,
    failureRate,
    requiresConfirmation: failureRate > 0.05
  };
}

export interface SchemaDriftReport {
  matchesFingerprint: boolean;
  addedColumns: string[];
  missingColumns: string[];
}

export function detectSchemaDrift(
  recipe: ImportRecipe,
  nextRows: readonly RawRow[]
): SchemaDriftReport {
  const prevCols = new Set(recipe.fields.map((f) => f.column));
  const nextColsList = [...new Set(nextRows.flatMap((r) => Object.keys(r)))];
  const nextCols = new Set(nextColsList);

  const addedColumns = nextColsList.filter((c) => !prevCols.has(c)).sort();
  const missingColumns = [...prevCols].filter((c) => !nextCols.has(c)).sort();
  const matchesFingerprint =
    computeColumnFingerprint(nextColsList) === recipe.columnFingerprint;

  return { matchesFingerprint, addedColumns, missingColumns };
}
