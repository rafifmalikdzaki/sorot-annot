import { SampleFieldSchema, createId, type Item, type LabelSetVersion, type PiiAnswer, type Project, type SampleField, type SampleFieldRevision, type TagValue, type TagValues } from "@sorot/core";
import type { AsyncTxQuery, DbPort, SqlParam } from "../db/port.js";
import { ApiError, parse, type Row, type VerifyApi } from "./context.js";

const MAX_FIELDS = 30;
const MAX_OPTIONS = 100;
const MAX_TEXT = 500;
const MAX_ITEMS = 50;
/** A dataset column with more different values than this is shown as text instead of choices. */
const MAX_DATASET_OPTIONS = 50;
const HIDDEN_COLUMNS = new Set(["text", "masked_text", "record_id"]);

export const datasetColumn = (field: SampleField) => field.id.replace(/^dataset:/, "");

export async function sampleFields(db: DbPort, projectId: string): Promise<SampleField[]> {
  const row = await db.get<Row>("SELECT data_json FROM label_set_versions WHERE project_id = ? ORDER BY version DESC LIMIT 1", [projectId]);
  return row ? (parse<LabelSetVersion>(row).sampleFields ?? []) : [];
}

export const reviewerFields = (fields: SampleField[]) => fields.filter((f) => f.filledBy === "annotator" && !f.archived);

function isEmpty(value: TagValue | undefined): boolean {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

/** The value as stored, or null when empty. Refuses one that does not fit the tag. */
function readValue(field: SampleField, value: unknown): TagValue {
  if (isEmpty(value as TagValue)) return null;
  const known = new Set(field.options.map((o) => o.id));
  if (field.kind === "one" && typeof value === "string" && known.has(value)) return value;
  if (field.kind === "many" && Array.isArray(value) && value.every((v) => known.has(v as string))) return [...new Set(value as string[])];
  if (field.kind === "text" && typeof value === "string") return value.trim().slice(0, MAX_TEXT) || null;
  if (field.kind === "number" && typeof value === "number" && Number.isFinite(value)) return value;
  if (field.kind === "date" && typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value) && !Number.isNaN(Date.parse(value))) return value;
  throw new ApiError(400, "bad_tag");
}

/** Keeps the tags reviewers fill in. Anything about other tags is dropped, so an open older page can still save. */
export function readTags(fields: SampleField[], input: unknown): TagValues {
  const values = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  return Object.fromEntries(
    reviewerFields(fields).flatMap((f) => {
      const value = Object.hasOwn(values, f.id) ? readValue(f, values[f.id]) : null;
      return value === null ? [] : [[f.id, value]];
    })
  );
}

export function missingTags(fields: SampleField[], answer: PiiAnswer): boolean {
  return reviewerFields(fields).some((f) => f.required && isEmpty(answer.tags?.[f.id]));
}

/** The newest organizer value of each tag, per row. */
export async function organizerTags(db: DbPort, itemIds: string[]): Promise<Map<string, TagValues>> {
  if (itemIds.length === 0) return new Map();
  const rows = await db.all<Row>(
    `SELECT data_json FROM sample_field_revisions WHERE item_id IN (${itemIds.map(() => "?").join(", ")}) ORDER BY created_at, id`,
    itemIds
  );
  const found = new Map<string, TagValues>();
  for (const r of rows) {
    const rev = parse<SampleFieldRevision>(r);
    found.set(rev.itemId, { ...found.get(rev.itemId), [rev.fieldId]: rev.value });
  }
  return found;
}

/** Tags that are not part of anyone's answer: from the dataset or an organizer. */
export function rowTags(fields: SampleField[], item: Item, organizer: TagValues | undefined): TagValues {
  return Object.fromEntries(
    fields.flatMap((f) => {
      if (f.archived || f.filledBy === "annotator") return [];
      const value = f.filledBy === "dataset" ? ((item.content[datasetColumn(f)] as TagValue | undefined) ?? null) : (organizer?.[f.id] ?? null);
      return isEmpty(value) ? [] : [[f.id, value]];
    })
  );
}

/** Values for people to read: option names instead of ids. */
export function readableTags(fields: SampleField[], values: TagValues): Record<string, TagValue> {
  return Object.fromEntries(
    fields.flatMap((f) => {
      const value = values[f.id];
      if (isEmpty(value)) return [];
      const name = (id: string) => f.options.find((o) => o.id === id)?.name ?? id;
      const shown = f.kind === "one" ? name(String(value)) : Array.isArray(value) ? value.map(name) : value!;
      return [[tagColumn(f), shown]];
    })
  );
}
export const tagColumn = (field: SampleField) => `tag_${field.name.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "")}`;

/** SQL that keeps rows whose tag has this value. Reviewer tags count each person's newest answer. */
export function tagFilter(field: SampleField, value: string): { sql: string; params: SqlParam[] } {
  const has = (text: string) => `%${text.replace(/[!%_]/g, "!$&")}%`;
  if (field.filledBy === "dataset") {
    return { sql: "i.data_json LIKE ? ESCAPE '!'", params: [has(`${JSON.stringify(datasetColumn(field))}:${JSON.stringify(value)}`)] };
  }
  const inValue = has(JSON.stringify(value));
  if (field.filledBy === "organizer") {
    const mine = has(`"fieldId":${JSON.stringify(field.id)}`);
    return {
      sql: `EXISTS (SELECT 1 FROM sample_field_revisions s WHERE s.item_id = i.id AND s.data_json LIKE ? ESCAPE '!' AND s.data_json LIKE ? ESCAPE '!'
        AND NOT EXISTS (SELECT 1 FROM sample_field_revisions n WHERE n.item_id = s.item_id AND n.data_json LIKE ? ESCAPE '!'
          AND (n.created_at, n.id) > (s.created_at, s.id)))`,
      params: [mine, inValue, mine]
    };
  }
  return {
    sql: `EXISTS (SELECT 1 FROM annotation_revisions r WHERE r.item_id = i.id AND r.submitted = 1 AND r.data_json LIKE ? ESCAPE '!'
      AND NOT EXISTS (SELECT 1 FROM annotation_revisions n WHERE n.item_id = r.item_id AND n.actor_id = r.actor_id AND n.submitted = 1
        AND (n.created_at, n.id) > (r.created_at, r.id)))`,
    params: [inValue]
  };
}

export function registerTagRoutes({ db, route, audit }: VerifyApi): void {
  /** Columns of the dataset that can be shown as a tag. */
  async function columns(projectId: string): Promise<string[]> {
    const rows = await db.all<Row>("SELECT data_json FROM items WHERE project_id = ? ORDER BY position LIMIT 20", [projectId]);
    const names = rows.flatMap((r) => Object.entries(parse<Item>(r).content).flatMap(([k, v]) => (typeof v === "string" && !HIDDEN_COLUMNS.has(k) ? [k] : [])));
    return [...new Set(names)].sort();
  }

  async function columnValues(projectId: string, column: string): Promise<string[]> {
    const value = db.dialect === "postgres" ? "(data_json::json -> 'content') ->> ?" : "json_extract(data_json, ?)";
    const key = db.dialect === "postgres" ? column : `$.content.${JSON.stringify(column)}`;
    const rows = await db.all<{ v: string | null }>(
      `SELECT DISTINCT v FROM (SELECT ${value} AS v FROM items WHERE project_id = ?) x WHERE v IS NOT NULL AND v <> '' ORDER BY v LIMIT ${MAX_DATASET_OPTIONS + 1}`,
      [key, projectId]
    );
    return rows.map((r) => String(r.v));
  }

  route("get", "/fields", "tag.manage", async (c, ctx) => c.json({ fields: await sampleFields(db, ctx.projectId), columns: await columns(ctx.projectId) }));

  /** Adds one tag or changes one. Choices are archived, never removed, and its form stays, so earlier answers keep their meaning. */
  route("post", "/fields", "tag.manage", async (c, ctx) => {
    const { field: input } = (await c.req.json()) as { field?: Record<string, unknown> };
    let wanted = SampleFieldSchema.safeParse({ ...input, inAgreement: false, order: 0 }).data;
    if (!wanted || !wanted.name.trim() || wanted.options.length > MAX_OPTIONS) throw new ApiError(400, "bad_tag");
    if (wanted.filledBy === "dataset") {
      const column = datasetColumn(wanted);
      if (!(await columns(ctx.projectId)).includes(column)) throw new ApiError(400, "bad_tag");
      const values = await columnValues(ctx.projectId, column);
      const few = values.length <= MAX_DATASET_OPTIONS;
      wanted = { ...wanted, id: `dataset:${column}`, kind: few ? "one" : "text", options: few ? values.map((v) => ({ id: v, name: v, archived: false })) : [] };
    } else if (wanted.id.startsWith("dataset:")) throw new ApiError(400, "bad_tag");
    const field = { ...wanted, name: wanted.name.trim().slice(0, 60), meaning: wanted.meaning.slice(0, MAX_TEXT) };
    const choices = field.kind === "one" || field.kind === "many";
    const active = field.options.filter((o) => !o.archived);
    const names = active.map((o) => o.name.trim().toLowerCase());
    if (!choices) field.options = [];
    else if (active.length === 0 || new Set(names).size !== names.length) throw new ApiError(400, "bad_options");
    const labelSet = await db.tx(function* (q) {
      const current = parse<LabelSetVersion>(
        (yield q.get<Row>("SELECT data_json FROM label_set_versions WHERE project_id = ? ORDER BY version DESC LIMIT 1", [ctx.projectId])) as Row
      );
      const fields = current.sampleFields ?? [];
      const before = fields.find((f) => f.id === field.id);
      if (before && (before.kind !== field.kind || before.filledBy !== field.filledBy)) throw new ApiError(409, "tag_form_fixed");
      if (fields.some((f) => f.id !== field.id && !f.archived && tagColumn(f) === tagColumn(field)) || tagColumn(field) === "tag_") throw new ApiError(400, "tag_name_used");
      if (!before && fields.length >= MAX_FIELDS) throw new ApiError(400, "too_many");
      const dropped = (before?.options ?? []).filter((o) => !field.options.some((x) => x.id === o.id)).map((o) => ({ ...o, archived: true }));
      const saved: SampleField = { ...field, order: before?.order ?? fields.length, options: [...field.options, ...dropped] };
      const next: LabelSetVersion = {
        ...current,
        id: createId(),
        version: current.version + 1,
        sampleFields: before ? fields.map((f) => (f.id === saved.id ? saved : f)) : [...fields, saved],
        createdAt: new Date().toISOString()
      };
      yield* saveLabelSet(q, ctx.projectId, next);
      yield* audit(q, ctx, "tag.saved", null);
      return next;
    });
    return c.json({ labelSet });
  });

  /** An organizer's value for one or more rows; earlier values stay in the history. */
  route("post", "/tags", "tag.manage", async (c, ctx) => {
    const input = (await c.req.json()) as { itemIds?: string[]; fieldId?: string; value?: unknown };
    const field = (await sampleFields(db, ctx.projectId)).find((f) => f.id === input.fieldId && f.filledBy === "organizer" && !f.archived);
    const itemIds = [...new Set(Array.isArray(input.itemIds) ? input.itemIds : [])];
    if (!field || itemIds.length === 0 || itemIds.length > MAX_ITEMS) throw new ApiError(400, "bad_tag");
    const value = readValue(field, input.value);
    await db.tx(function* (q) {
      const found = (yield q.all<{ id: string }>(
        `SELECT id FROM items WHERE project_id = ? AND id IN (${itemIds.map(() => "?").join(", ")})`,
        [ctx.projectId, ...itemIds]
      )) as Array<{ id: string }>;
      if (found.length !== itemIds.length) throw new ApiError(404, "not_found");
      const createdAt = new Date().toISOString();
      const revs: SampleFieldRevision[] = itemIds.map((itemId) => ({ id: createId(), projectId: ctx.projectId, itemId, fieldId: field.id, actorId: ctx.actor.id, value, createdAt }));
      yield q.run(
        `INSERT INTO sample_field_revisions (id, project_id, item_id, created_at, data_json) VALUES ${revs.map(() => "(?, ?, ?, ?, ?)").join(", ")}`,
        revs.flatMap((r) => [r.id, r.projectId, r.itemId, r.createdAt, JSON.stringify(r)])
      );
      yield* audit(q, ctx, "tag.filled", null);
    });
    return c.json({ ok: true });
  });
}

export function* saveLabelSet(q: AsyncTxQuery, projectId: string, next: LabelSetVersion): Generator<Promise<unknown>, void, unknown> {
  yield q.run("INSERT INTO label_set_versions (id, project_id, version, data_json) VALUES (?, ?, ?, ?)", [next.id, projectId, next.version, JSON.stringify(next)]);
  const project = parse<Project>((yield q.get<Row>("SELECT data_json FROM projects WHERE id = ?", [projectId])) as Row);
  yield q.run("UPDATE projects SET data_json = ? WHERE id = ?", [JSON.stringify({ ...project, activeLabelSetVersion: next.version }), projectId]);
}

/** One value for the export: the decision's, or the reviewers' when they all agree. */
export function agreedTags(fields: SampleField[], decided: PiiAnswer | null, answers: PiiAnswer[]): TagValues {
  if (decided) return decided.tags ?? {};
  return Object.fromEntries(
    reviewerFields(fields).flatMap((f) => {
      const keys = new Set(answers.map((a) => JSON.stringify([a.tags?.[f.id] ?? null].flat().sort())));
      const value = answers[0]?.tags?.[f.id];
      return keys.size === 1 && !isEmpty(value) ? [[f.id, value!]] : [];
    })
  );
}
