import { z } from "zod";
import {
  AnnotationRevisionSchema,
  AssignmentSchema,
  DecisionSchema,
  GuidelineVersionSchema,
  ImportRecipeSchema,
  IsoTimestampSchema,
  ItemSchema,
  LabelSetVersionSchema,
  MemberSchema,
  ProjectSchema,
  QuarantineRowSchema,
  SampleFieldRevisionSchema,
  ThreadSchema,
  WorkspaceSchema,
  verifyQuote
} from "@sorot/core";
import { ProjectTemplateSchema } from "@sorot/template";

export const SOROT_JSON_VERSION = 1 as const;

export const SorotBundleSchema = z.object({
  format_version: z.literal(SOROT_JSON_VERSION),
  position_unit: z.literal("unicode_code_point"),
  exportedAt: IsoTimestampSchema,
  workspace: WorkspaceSchema,
  project: ProjectSchema,
  template: ProjectTemplateSchema,
  members: z.array(MemberSchema),
  labelSetVersions: z.array(LabelSetVersionSchema),
  guidelineVersions: z.array(GuidelineVersionSchema),
  items: z.array(ItemSchema),
  assignments: z.array(AssignmentSchema),
  revisions: z.array(AnnotationRevisionSchema),
  decisions: z.array(DecisionSchema),
  sampleFieldRevisions: z.array(SampleFieldRevisionSchema),
  threads: z.array(ThreadSchema),
  importRecipes: z.array(ImportRecipeSchema),
  quarantineRows: z.array(QuarantineRowSchema)
});

export type SorotBundle = z.infer<typeof SorotBundleSchema>;

export interface BrokenQuoteIssue {
  itemId: string;
  revisionId: string;
  spanId: string;
  start: number;
  end: number;
  expected: string;
  actual: string;
  reason: "out_of_bounds" | "invalid_range" | "quote_mismatch";
}

export interface ImportSorotResult {
  bundle: SorotBundle;
  brokenQuotes: BrokenQuoteIssue[];
}

export function migrateSorotJson(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid .sorot.json: expected a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  const ver = obj.format_version;
  if (typeof ver !== "number") {
    throw new Error("Invalid .sorot.json: missing numeric format_version");
  }
  if (ver > SOROT_JSON_VERSION) {
    throw new Error(
      `Unsupported .sorot.json format_version ${ver}; this version of Sorot supports up to ${SOROT_JSON_VERSION}`
    );
  }
  return raw;
}

export function exportSorotJson(bundle: SorotBundle): string {
  const validated = SorotBundleSchema.parse(bundle);
  return JSON.stringify(validated, null, 2);
}

export function importSorotJson(jsonText: string): ImportSorotResult {
  const raw: unknown = JSON.parse(jsonText);
  const migrated = migrateSorotJson(raw);
  const bundle = SorotBundleSchema.parse(migrated);

  const itemById = new Map(bundle.items.map((it) => [it.id, it]));
  const brokenQuotes: BrokenQuoteIssue[] = [];

  for (const rev of bundle.revisions) {
    const item = itemById.get(rev.itemId);
    const text = item && typeof item.content.text === "string" ? item.content.text : null;
    if (text === null) continue;

    for (const payload of rev.payload) {
      if (payload.type !== "span") continue;
      const check = verifyQuote(text, payload.start, payload.end, payload.quote);
      if (!check.valid) {
        brokenQuotes.push({
          itemId: rev.itemId,
          revisionId: rev.id,
          spanId: payload.id,
          start: payload.start,
          end: payload.end,
          expected: check.expected,
          actual: check.actual,
          reason: check.reason
        });
      }
    }
  }

  return { bundle, brokenQuotes };
}
