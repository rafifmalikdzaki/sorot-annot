import {
  buildCocoJson,
  buildConllBio,
  buildDpoPreferencesJsonl,
  buildExport,
  buildPaddleOcrExport,
  buildParquetBuffer,
  buildReportPdf,
  buildSpacyJsonl,
  buildSquad2Json,
  buildTrlChatJsonl,
  buildExportZip,
  buildYoloExport,
  type ExportScope,
  type SorotBundle,
  type TabularFormat
} from "@sorot/format";
import type {
  AnnotationRevision,
  Assignment,
  Decision,
  GuidelineVersion,
  ImportRecipe,
  Item,
  LabelSetVersion,
  Member,
  Project,
  QuarantineRow,
  SampleFieldRevision,
  Thread,
  Workspace
} from "@sorot/core";
import type { ProjectTemplate } from "@sorot/template";
import type { DbPort } from "./db/port.js";

const TABULAR = new Set(["csv", "csv_excel", "tsv", "json", "jsonl"]);

export interface ExportJobOptions {
  format?: string;
  scope?: string;
  anonymize?: boolean;
  itemIds?: string[];
}

const parse = <T>(row: { data_json: string }) => JSON.parse(row.data_json) as T;

async function loadJson<T>(db: DbPort, sql: string, params: Array<string | number> = []): Promise<T[]> {
  return (await db.all<{ data_json: string }>(sql, params)).map((row) => parse<T>(row));
}

/** Builds one downloadable export from the stored project, honoring format, scope, and names. */
export async function buildProjectExport(
  db: DbPort,
  projectId: string,
  options: ExportJobOptions
): Promise<{ bytes: Uint8Array; contentType: string; filename: string }> {
  const projectRow = await db.get<{ data_json: string }>("SELECT data_json FROM projects WHERE id = ?", [projectId]);
  if (!projectRow) throw new Error("not_found");
  const project = parse<Project>(projectRow);
  const workspace =
    (await db.get<{ id: string; name: string; created_at: string }>("SELECT id, name, created_at FROM workspaces WHERE id = ?", [
      project.workspaceId
    ])) ?? { id: project.workspaceId, name: "Sorot Server", created_at: project.createdAt };
  const wanted = options.itemIds?.filter(Boolean) ?? [];
  const itemFilter = wanted.length > 0 ? ` AND id IN (${wanted.map(() => "?").join(",")})` : "";
  const items = await loadJson<Item>(
    db,
    `SELECT data_json FROM items WHERE project_id = ?${itemFilter} ORDER BY COALESCE(position, 0), id`,
    wanted.length > 0 ? [projectId, ...wanted] : [projectId]
  );
  const ids = items.map((item) => item.id);
  const inItems = ids.length > 0 ? ` AND item_id IN (${ids.map(() => "?").join(",")})` : " AND 1 = 0";
  const bundle: SorotBundle = {
    format_version: 1,
    position_unit: "unicode_code_point",
    exportedAt: new Date().toISOString(),
    workspace: { id: workspace.id, name: workspace.name, createdAt: workspace.created_at } satisfies Workspace,
    project,
    template: (project.template ?? { sorot: 1, name: project.name, description: "", guideline: "", content: ["text"], answers: [], tags: [], team: {}, theme: {} }) as ProjectTemplate,
    members: await loadJson<Member>(db, "SELECT data_json FROM members WHERE project_id = ?", [projectId]),
    labelSetVersions: await loadJson<LabelSetVersion>(db, "SELECT data_json FROM label_set_versions WHERE project_id = ? ORDER BY version", [projectId]),
    guidelineVersions: await loadJson<GuidelineVersion>(db, "SELECT data_json FROM guideline_versions WHERE project_id = ? ORDER BY version", [projectId]),
    items,
    assignments: await loadJson<Assignment>(db, `SELECT data_json FROM assignments WHERE project_id = ?${inItems}`, ids.length ? [projectId, ...ids] : [projectId]),
    revisions: await loadJson<AnnotationRevision>(
      db,
      `SELECT data_json FROM annotation_revisions WHERE project_id = ?${inItems} ORDER BY created_at`,
      ids.length ? [projectId, ...ids] : [projectId]
    ),
    decisions: await loadJson<Decision>(
      db,
      `SELECT data_json FROM decisions WHERE project_id = ?${inItems} ORDER BY created_at`,
      ids.length ? [projectId, ...ids] : [projectId]
    ),
    sampleFieldRevisions: await loadJson<SampleFieldRevision>(
      db,
      `SELECT data_json FROM sample_field_revisions WHERE project_id = ?${inItems}`,
      ids.length ? [projectId, ...ids] : [projectId]
    ),
    threads: await loadJson<Thread>(db, `SELECT data_json FROM threads WHERE project_id = ?${inItems}`, ids.length ? [projectId, ...ids] : [projectId]),
    importRecipes: await loadJson<ImportRecipe>(db, "SELECT data_json FROM import_recipes WHERE project_id = ?", [projectId]),
    quarantineRows: await loadJson<QuarantineRow>(db, "SELECT data_json FROM quarantine_rows WHERE project_id = ?", [projectId])
  };

  const format = options.format ?? "jsonl";
  const scope = (["final", "annotations", "reviews", "agreement"].includes(options.scope ?? "") ? options.scope : "annotations") as ExportScope;
  const anonymize = options.anonymize !== false;

  if (TABULAR.has(format)) {
    const built = buildExport(bundle, { format: format as TabularFormat, scope, anonymize });
    const file = built.files[0]!;
    return { bytes: new TextEncoder().encode(file.content), contentType: file.mimeType, filename: file.name };
  }
  if (format === "conll") {
    const file = buildConllBio(bundle).files[0]!;
    return { bytes: new TextEncoder().encode(file.content), contentType: file.mimeType, filename: file.name };
  }
  if (format === "spacy") {
    const file = buildSpacyJsonl(bundle).files[0]!;
    return { bytes: new TextEncoder().encode(file.content), contentType: file.mimeType, filename: file.name };
  }
  if (format === "coco") {
    const file = buildCocoJson(bundle).files[0]!;
    return { bytes: new TextEncoder().encode(file.content), contentType: file.mimeType, filename: file.name };
  }
  if (format === "yolo") {
    const built = buildYoloExport(bundle);
    if (built.files.length === 1) {
      const file = built.files[0]!;
      return { bytes: new TextEncoder().encode(file.content), contentType: file.mimeType, filename: file.name };
    }
    return { bytes: await buildExportZip(built.files), contentType: "application/zip", filename: "sorot-yolo.zip" };
  }
  if (format === "trl_chat") {
    const file = buildTrlChatJsonl(bundle).files[0]!;
    return { bytes: new TextEncoder().encode(file.content), contentType: file.mimeType, filename: file.name };
  }
  if (format === "dpo") {
    const file = buildDpoPreferencesJsonl(bundle).files[0]!;
    return { bytes: new TextEncoder().encode(file.content), contentType: file.mimeType, filename: file.name };
  }
  if (format === "paddleocr") {
    const file = buildPaddleOcrExport(bundle).files[0]!;
    return { bytes: new TextEncoder().encode(file.content), contentType: file.mimeType, filename: file.name };
  }
  if (format === "squad2") {
    const file = buildSquad2Json(bundle).files[0]!;
    return { bytes: new TextEncoder().encode(file.content), contentType: file.mimeType, filename: file.name };
  }
  if (format === "parquet") {
    const buf = buildParquetBuffer(bundle, { hasImages: false });
    return { bytes: new Uint8Array(buf), contentType: "application/vnd.apache.parquet", filename: "sorot-export.parquet" };
  }
  if (format === "pdf") {
    const bytes = buildReportPdf(project.name, [`Items: ${items.length}`]);
    return { bytes, contentType: "application/pdf", filename: "sorot-report.pdf" };
  }
  const built = buildExport(bundle, { format: "jsonl", scope, anonymize });
  const file = built.files[0]!;
  return { bytes: new TextEncoder().encode(file.content), contentType: file.mimeType, filename: file.name };
}
