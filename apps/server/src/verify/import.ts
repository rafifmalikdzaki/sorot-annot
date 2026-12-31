import { createHash } from "node:crypto";
import {
  buildMaskedText,
  createId,
  findPiiProblem,
  sortEntities,
  type Item,
  type Label,
  type PiiEntity,
  type Project
} from "@sorot/core";
import type { DbPort, SqlParam } from "../db/port.js";
import { PII_GUIDELINE } from "./guideline.js";

export interface PiiImportSplit {
  split: string;
  rows: Record<string, unknown>[];
}

export interface PiiImportOptions {
  projectName: string;
  dataset: string;
  revision: string;
  /** Share of rows checked by two people. */
  overlap?: number;
  onProgress?: (done: number, total: number) => void;
  /** First row position for this chunk. Chunked jobs pass the job cursor. */
  startPosition?: number;
  /** Record IDs that two people check, computed on the full split before any write. */
  doubleChecked?: readonly string[];
}

export interface PiiImportResult {
  projectId: string;
  added: number;
  alreadyThere: number;
  doubleChecked: number;
}

const BATCH = 400;
const PALETTE = ["#B8F28A", "#7FD0FF", "#FF9DB8", "#FFB057", "#FFE94D"];

/** Parquet integers arrive as BigInt, which JSON cannot store. */
function plain(value: unknown): unknown {
  if (typeof value === "bigint") return Number(value);
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}

const hash = (s: string) => createHash("sha256").update(s).digest("hex");

/** Stable random order: seeded by id, so a re-run gives the same result. */
function shuffled<T extends { recordId: string }>(rows: T[], seed: string): T[] {
  return rows
    .map((row) => ({ row, key: hash(`${seed}:${row.recordId}`) }))
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map((x) => x.row);
}

/** Checks everything before writing anything. Error text names record IDs, never their content. */
export function preparePiiRows(splits: readonly PiiImportSplit[], overlap: number) {
  const seen = new Set<string>();
  const problems: string[] = [];
  const out: Array<{ recordId: string; split: string; content: Record<string, unknown>; slots: number }> = [];
  for (const { split, rows } of splits) {
    const ready = rows.map((raw, index) => {
      const content = plain(raw) as Record<string, unknown>;
      const recordId = typeof content.record_id === "string" ? content.record_id : "";
      const at = recordId || `${split} row ${index + 1}`;
      if (!recordId) problems.push(`${at}: missing record_id`);
      if (seen.has(recordId)) problems.push(`${at}: duplicate record_id`);
      seen.add(recordId);
      const entities = Array.isArray(content.entities) ? sortEntities(content.entities as PiiEntity[]) : null;
      if (typeof content.text !== "string" || !entities) {
        problems.push(`${at}: missing text or entities`);
      } else {
        const problem = findPiiProblem(content.text, entities);
        if (problem) problems.push(`${at}: ${problem}`);
        else if (buildMaskedText(content.text, entities) !== content.masked_text) {
          problems.push(`${at}: masked_text does not match entities`);
        }
        content.entities = entities;
      }
      return { recordId, split, content, slots: 1 };
    });
    const doubled = new Set(
      shuffled(ready, "overlap").slice(0, Math.round(ready.length * overlap)).map((r) => r.recordId)
    );
    out.push(...shuffled(ready, "order").map((r) => ({ ...r, slots: doubled.has(r.recordId) ? 2 : 1 })));
  }
  if (problems.length > 0) {
    throw new Error(`${problems.length} rows failed checks; nothing was imported.\n${problems.slice(0, 20).join("\n")}`);
  }
  return out;
}

export function piiItemFromRow(projectId: string, rowIndex: number, raw: Record<string, unknown>, split: string, slots: number): Item {
  const content = plain(raw) as Record<string, unknown>;
  const recordId = typeof content.record_id === "string" ? content.record_id : `row-${rowIndex}`;
  return {
    id: createId(),
    projectId,
    externalId: recordId,
    content,
    hash: `sha256:${hash(JSON.stringify(content))}`,
    batch: split,
    group: null,
    page: null,
    sourceRef: null,
    datasetTags: {},
    inAgreementSet: slots > 1,
    createdAt: new Date().toISOString()
  };
}

export async function importPii(
  db: DbPort,
  splits: readonly PiiImportSplit[],
  options: PiiImportOptions
): Promise<PiiImportResult> {
  const prepared = preparePiiRows(splits, options.overlap ?? 0.1);
  const doubled = options.doubleChecked ? new Set(options.doubleChecked) : null;
  const rows = doubled ? prepared.map((row) => ({ ...row, slots: doubled.has(row.recordId) ? 2 : 1 })) : prepared;
  const now = new Date().toISOString();
  const labels = [...new Set(rows.flatMap((r) => (r.content.entities as PiiEntity[]).map((e) => e.label)))].sort();
  const sourceRef = `${options.dataset}@${options.revision}`;

  const projectId = await db.tx(function* (q) {
    const projects = (yield q.all<{ data_json: string }>("SELECT data_json FROM projects")) as Array<{ data_json: string }>;
    const existing = projects
      .map((p) => JSON.parse(p.data_json) as Project)
      .find((p) => p.workflow === "pii_verify" && p.name === options.projectName);
    if (existing) {
      if (existing.description !== sourceRef) {
        throw new Error(`Project "${options.projectName}" was imported from ${existing.description}. Use another name.`);
      }
      return existing.id;
    }
    let ws = (yield q.get<{ id: string }>("SELECT id FROM workspaces ORDER BY created_at LIMIT 1")) as { id: string } | undefined;
    if (!ws) {
      ws = { id: createId() };
      yield q.run("INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)", [ws.id, "Sorot Server", now]);
    }
    const project: Project = {
      id: createId(),
      workspaceId: ws.id,
      name: options.projectName,
      description: sourceRef,
      locale: "id",
      blindMode: true,
      annotatorsPerItem: 1,
      activeLabelSetVersion: 1,
      activeGuidelineVersion: 1,
      templateVersion: 1,
      workflow: "pii_verify",
      createdAt: now,
      archivedAt: null
    };
    yield q.run("INSERT INTO projects (id, workspace_id, data_json, created_at) VALUES (?, ?, ?, ?)", [
      project.id, ws.id, JSON.stringify(project), now
    ]);
    const labelSet = {
      id: createId(),
      projectId: project.id,
      version: 1,
      labels: labels.map((name, i): Label => ({
        id: name, name, meaning: "", color: PALETTE[i % PALETTE.length]!, key: null, order: i, archived: false
      })),
      sampleFields: [],
      createdAt: now
    };
    yield q.run("INSERT INTO label_set_versions (id, project_id, version, data_json) VALUES (?, ?, 1, ?)", [
      labelSet.id, project.id, JSON.stringify(labelSet)
    ]);
    const guideline = { id: createId(), projectId: project.id, version: 1, markdown: PII_GUIDELINE, createdAt: now };
    yield q.run("INSERT INTO guideline_versions (id, project_id, version, data_json) VALUES (?, ?, 1, ?)", [
      guideline.id, project.id, JSON.stringify(guideline)
    ]);
    return project.id;
  });

  let added = 0;
  for (let start = 0; start < rows.length; start += BATCH) {
    const batch = rows.slice(start, start + BATCH);
    const params: SqlParam[] = [];
    batch.forEach((r, i) => {
      const item: Item = {
        id: createId(),
        projectId,
        externalId: r.recordId,
        content: r.content,
        hash: `sha256:${hash(JSON.stringify(r.content))}`,
        batch: r.split,
        group: null,
        page: null,
        sourceRef: null,
        datasetTags: {},
        inAgreementSet: r.slots > 1,
        createdAt: now
      };
      const search = `${r.recordId} ${typeof r.content.text === "string" ? r.content.text : ""}`.toLowerCase();
      params.push(item.id, projectId, r.recordId, (options.startPosition ?? 0) + start + i, r.slots, r.split, search, JSON.stringify(item));
    });
    const res = await db.run(
      `INSERT INTO items (id, project_id, external_id, position, slots, split, search_text, data_json)
       VALUES ${batch.map(() => "(?, ?, ?, ?, ?, ?, ?, ?)").join(", ")}
       ON CONFLICT (project_id, external_id) DO NOTHING`,
      params
    );
    added += res.changes;
    options.onProgress?.(Math.min(start + BATCH, rows.length), rows.length);
  }
  return {
    projectId,
    added,
    alreadyThere: rows.length - added,
    doubleChecked: rows.filter((r) => r.slots > 1).length
  };
}
