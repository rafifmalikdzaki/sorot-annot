import { z } from "zod";

export const CONTENT_KINDS = [
  "text",
  "text_b",
  "image",
  "question",
  "responses",
  "messages",
  "draft",
  "instruction",
  "audio",
  "signal",
  "video",
  "volume",
  "cloud",
  "pdf"
] as const;

export type ContentKind = (typeof CONTENT_KINDS)[number];
export const ContentKindSchema = z.enum(CONTENT_KINDS);

export const TEMPLATE_ANSWER_TYPES = [
  "choice",
  "highlight",
  "scale",
  "caption",
  "write",
  "correction",
  "compare",
  "rank",
  "qa",
  "turns",
  "relation",
  "box",
  "polygon",
  "transcribe",
  "fields",
  "tree",
  "keypoints",
  "mask",
  "segments",
  "events",
  "tracks",
  "contours",
  "cuboids",
  "pages"
] as const;

export type TemplateAnswerType = (typeof TEMPLATE_ANSWER_TYPES)[number];
export const TemplateAnswerTypeSchema = z.enum(TEMPLATE_ANSWER_TYPES);

export const FREE_TEXT_ANSWER_TYPES = new Set<TemplateAnswerType>([
  "write",
  "caption",
  "correction",
  "qa",
  "transcribe",
  "fields",
  "relation"
]);

export interface TemplateOptionObject {
  id: string;
  name: string;
  color?: string | undefined;
  meaning?: string | undefined;
  children?: TemplateOption[] | undefined;
}

export type TemplateOption = string | TemplateOptionObject;

export const TemplateOptionSchema: z.ZodType<TemplateOption> = z.lazy(() =>
  z.union([
    z.string().min(1),
    z.strictObject({
      id: z.string().min(1),
      name: z.string().min(1),
      color: z.string().min(1).optional(),
      meaning: z.string().optional(),
      children: z.array(TemplateOptionSchema).optional()
    })
  ])
);

export const TemplateAnswerSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  type: TemplateAnswerTypeSchema,
  options: z.array(TemplateOptionSchema).optional(),
  required: z.boolean().optional(),
  many: z.boolean().optional(),
  count: z.boolean().optional(),
  min: z.number().finite().optional(),
  max: z.number().finite().optional(),
  minWords: z.number().int().min(0).optional(),
  maxWords: z.number().int().min(1).optional(),
  from: z.string().min(1).optional(),
  help: z.string().optional(),
  points: z.array(z.string().min(1)).optional(),
  edges: z.array(z.tuple([z.string().min(1), z.string().min(1)])).optional(),
  flip: z.array(z.tuple([z.string().min(1), z.string().min(1)])).optional(),
  speakers: z.array(z.string().min(1)).optional(),
  text: z.boolean().optional()
});

export type TemplateAnswer = z.infer<typeof TemplateAnswerSchema>;

export const TemplateTagSchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  options: z.array(TemplateOptionSchema).optional(),
  required: z.boolean().optional(),
  many: z.boolean().optional(),
  by: z.enum(["dataset", "organizer", "annotator"]).optional()
});

export type TemplateTag = z.infer<typeof TemplateTagSchema>;

export const ProjectTemplateSchema = z.strictObject({
  sorot: z.literal(1),
  name: z.string().min(1),
  description: z.string().default(""),
  guideline: z.string().default(""),
  content: z.array(ContentKindSchema).min(1),
  answers: z.array(TemplateAnswerSchema).min(1),
  tags: z.array(TemplateTagSchema).default([]),
  team: z
    .strictObject({
      perItem: z.number().int().min(1).max(10).default(2),
      blind: z.boolean().default(true)
    })
    .default({ perItem: 2, blind: true }),
  theme: z
    .strictObject({
      accent: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
      title: z.string().min(1).optional()
    })
    .default({})
});

export type ProjectTemplate = z.infer<typeof ProjectTemplateSchema>;
