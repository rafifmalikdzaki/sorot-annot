import type { AnswerPayload } from "./payloads.js";
import type { Item, SampleField, SampleFieldRevision } from "./domain.js";

export type TagValues = Extract<AnswerPayload, { type: "sample_tags" }>["values"];
export type TagValue = TagValues[string];

export const isEmptyTag = (value: TagValue | undefined): boolean => value === undefined || value === null || String(value).trim() === "";

/** A tag value as people read it: the names of choices, not their ids. */
export function tagText(field: SampleField, value: TagValue): string {
  const name = (id: string) => field.options.find((o) => o.id === id)?.name ?? id;
  if (Array.isArray(value)) return value.map(name).join(", ");
  return value === null ? "" : field.kind === "one" ? name(String(value)) : String(value);
}

/** Tags people fill in while labelling. They always have to be shown, or a required one could never be answered. */
export function labellerFields(fields: readonly SampleField[]): SampleField[] {
  return fields.filter((f) => f.filledBy === "annotator" && !f.archived);
}

export function missingTags(fields: readonly SampleField[], values: TagValues): SampleField[] {
  return labellerFields(fields).filter((f) => f.required && isEmptyTag(values[f.id]));
}

/** Tags inside one person's answer, by tag name. */
export function answerTags(answer: readonly AnswerPayload[], fields: readonly SampleField[]): Record<string, string> {
  const values = answer.find((p) => p.type === "sample_tags")?.values ?? {};
  return Object.fromEntries(fields.filter((f) => !isEmptyTag(values[f.id])).map((f) => [f.name, tagText(f, values[f.id]!)]));
}

/** Tags of an item: what came with the data, then what organizers set in Sorot, where the newest wins. */
export function itemTags(item: Item, fields: readonly SampleField[], revisions: readonly SampleFieldRevision[]): Record<string, TagValue> {
  const tags: Record<string, TagValue> = { ...(item.datasetTags as Record<string, TagValue>) };
  for (const r of revisions) {
    const field = fields.find((f) => f.id === r.fieldId);
    // A tag from the data keeps its column name, so a change replaces the value that came with the row.
    tags[field && field.filledBy !== "dataset" ? field.name : r.fieldId] = field ? tagText(field, r.value) : r.value;
  }
  return Object.fromEntries(Object.entries(tags).filter(([, v]) => !isEmptyTag(v)));
}
