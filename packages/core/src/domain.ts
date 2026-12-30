import { z } from "zod";
import { ServerGeneratedIdSchema, UlidSchema } from "./ids.js";
import { AnswerPayloadSchema, SampleTagValueSchema } from "./payloads.js";

export const IsoTimestampSchema = z.string().datetime();
export type IsoTimestamp = z.infer<typeof IsoTimestampSchema>;

export const RoleSchema = z.enum(["admin", "organizer", "annotator", "reviewer"]);
export type Role = z.infer<typeof RoleSchema>;

export const WorkspaceSchema = z.object({
  id: UlidSchema,
  name: z.string().min(1),
  createdAt: IsoTimestampSchema
});
export type Workspace = z.infer<typeof WorkspaceSchema>;

export const MetricDefinitionSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  name: z.string().min(1),
  language: z.enum(["lod", "latex", "python"]),
  source: z.string().min(1),
  view: z.record(z.string(), z.unknown()).default({})
});
export type MetricDefinition = z.infer<typeof MetricDefinitionSchema>;

export const ProjectSchema = z.object({
  id: UlidSchema,
  workspaceId: UlidSchema,
  name: z.string().min(1),
  description: z.string().default(""),
  locale: z.enum(["id", "en"]).default("id"),
  blindMode: z.boolean().default(true),
  annotatorsPerItem: z.number().int().min(1).max(10).default(2),
  activeLabelSetVersion: z.number().int().min(1).default(1),
  activeGuidelineVersion: z.number().int().min(1).default(1),
  templateVersion: z.number().int().min(1).default(1),
  /** Project template, stored here so every member gets the same screen. Validated by @sorot/template. */
  template: z.unknown().optional(),
  workflow: z.enum(["standard", "pii_verify"]).optional(),
  /** Formulas organizers saved for this project. */
  formulas: z.array(MetricDefinitionSchema).optional(),
  createdAt: IsoTimestampSchema,
  archivedAt: IsoTimestampSchema.nullable().default(null)
});
export type Project = z.infer<typeof ProjectSchema>;

export const MemberSchema = z.object({
  id: UlidSchema,
  workspaceId: UlidSchema,
  projectId: UlidSchema.nullable(),
  userId: z.string().min(1).optional(),
  displayName: z.string().min(1),
  email: z.string().email().nullable().default(null),
  role: RoleSchema,
  active: z.boolean().default(true),
  createdAt: IsoTimestampSchema
});
export type Member = z.infer<typeof MemberSchema>;

export const LabelSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  meaning: z.string().default(""),
  color: z.string().min(1),
  key: z.string().max(4).nullable().default(null),
  order: z.number().int().min(0),
  archived: z.boolean().default(false)
});
export type Label = z.infer<typeof LabelSchema>;

export const SampleFieldKindSchema = z.enum(["one", "many", "text", "number", "date"]);
export const SampleFieldFillerSchema = z.enum(["dataset", "organizer", "annotator"]);

export const SampleFieldOptionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  archived: z.boolean().default(false)
});

export const SampleFieldSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    meaning: z.string().default(""),
    kind: SampleFieldKindSchema,
    options: z.array(SampleFieldOptionSchema).default([]),
    filledBy: SampleFieldFillerSchema,
    required: z.boolean().default(false),
    visibleToAnnotator: z.boolean().default(true),
    inAgreement: z.boolean().default(false),
    order: z.number().int().min(0),
    archived: z.boolean().default(false)
  })
  .refine((f) => (!f.required && !f.inAgreement) || f.filledBy === "annotator", {
    message: "required and inAgreement are only allowed for annotator-filled sample fields"
  })
  .refine((f) => !f.inAgreement || f.kind === "one" || f.kind === "many", {
    message: "inAgreement is only allowed for kind one or many"
  });
export type SampleField = z.infer<typeof SampleFieldSchema>;

export const SampleFieldRevisionSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  itemId: UlidSchema,
  fieldId: z.string().min(1),
  actorId: z.string().min(1),
  value: SampleTagValueSchema,
  createdAt: IsoTimestampSchema
});
export type SampleFieldRevision = z.infer<typeof SampleFieldRevisionSchema>;

export const LabelSetVersionSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  version: z.number().int().min(1),
  labels: z.array(LabelSchema),
  sampleFields: z.array(SampleFieldSchema).default([]),
  createdAt: IsoTimestampSchema
});
export type LabelSetVersion = z.infer<typeof LabelSetVersionSchema>;

export const GuidelineVersionSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  version: z.number().int().min(1),
  markdown: z.string(),
  createdAt: IsoTimestampSchema
});
export type GuidelineVersion = z.infer<typeof GuidelineVersionSchema>;

export const SourceRefSchema = z.object({
  sourceId: UlidSchema,
  revision: z.string().min(1),
  rowIndex: z.number().int().min(0),
  split: z.string().optional(),
  assetRefs: z.record(z.string(), z.string()).optional()
});
export type SourceRef = z.infer<typeof SourceRefSchema>;

export const ItemContentSchema = z.record(z.string(), z.unknown());

export const ItemSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  externalId: z.string().nullable().default(null),
  content: ItemContentSchema,
  hash: z.string().min(1),
  batch: z.string().default("default"),
  group: z.string().nullable().default(null),
  page: z.number().int().min(1).nullable().default(null),
  sourceRef: SourceRefSchema.nullable().default(null),
  datasetTags: z.record(z.string(), SampleTagValueSchema).default({}),
  inAgreementSet: z.boolean().default(true),
  createdAt: IsoTimestampSchema
});
export type Item = z.infer<typeof ItemSchema>;

export const DatasetSourceSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  kind: z.enum(["local_file", "huggingface", "url_s3", "google_drive", "server_folder"]),
  ref: z.string().min(1),
  revision: z.string().min(1),
  config: z.string().nullable().default(null),
  split: z.string().nullable().default(null),
  columns: z.array(z.string()),
  sampling: z.enum(["head", "random", "stratified"]),
  seed: z.number().int(),
  license: z.string().nullable().default(null),
  createdAt: IsoTimestampSchema
});
export type DatasetSource = z.infer<typeof DatasetSourceSchema>;

export const DeliverySchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  destination: z.enum(["huggingface", "google_drive", "s3", "r2", "server_folder", "zenodo"]),
  ref: z.string().min(1),
  projectVersion: z.number().int().min(1),
  files: z.array(z.string()),
  commit: z.string().nullable().default(null),
  status: z.enum(["pending", "uploading", "completed", "failed"]),
  createdAt: IsoTimestampSchema
});
export type Delivery = z.infer<typeof DeliverySchema>;

export const AssignmentSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  itemId: UlidSchema,
  annotatorId: z.string().min(1),
  createdAt: IsoTimestampSchema
});
export type Assignment = z.infer<typeof AssignmentSchema>;

export const RevisionFlagSchema = z.enum(["unsure", "skipped", "broken_quote"]);
export type RevisionFlag = z.infer<typeof RevisionFlagSchema>;
export const RevisionKindSchema = z.enum(["draft", "submit", "undo", "restore"]);
export type RevisionKind = z.infer<typeof RevisionKindSchema>;

export const AnnotationRevisionSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  itemId: UlidSchema,
  actorId: z.string().min(1),
  parentId: UlidSchema.nullable(),
  kind: RevisionKindSchema,
  labelSetVersion: z.number().int().min(1),
  guidelineVersion: z.number().int().min(1),
  seconds: z.number().finite().min(0),
  payload: z.array(AnswerPayloadSchema),
  flags: z.array(RevisionFlagSchema).default([]),
  skipReason: z.string().nullable().optional(),
  submittedAt: IsoTimestampSchema.nullable(),
  createdAt: IsoTimestampSchema
});
export type AnnotationRevision = z.infer<typeof AnnotationRevisionSchema>;

export const DecisionActionSchema = z.enum([
  "approve",
  "request_revision",
  "tie_break_approve"
]);

export const DecisionSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  itemId: UlidSchema,
  reviewerId: z.string().min(1),
  segment: z
    .object({
      start: z.number().int().min(0),
      end: z.number().int().min(1)
    })
    .nullable(),
  labelId: z.string().min(1).nullable(),
  action: DecisionActionSchema.default("approve"),
  reason: z.string().default(""),
  /** Final answer chosen by the decider, when it is more than one label. */
  payload: z.array(AnswerPayloadSchema).optional(),
  createdAt: IsoTimestampSchema
});
export type Decision = z.infer<typeof DecisionSchema>;

export const CommentKindSchema = z.enum(["tanya", "alasan", "usul_aturan"]);
export type CommentKind = z.infer<typeof CommentKindSchema>;

export const CommentSchema = z.object({
  id: UlidSchema,
  threadId: UlidSchema,
  authorId: z.string().min(1),
  kind: CommentKindSchema,
  body: z.string().min(1),
  createdAt: IsoTimestampSchema
});
export type Comment = z.infer<typeof CommentSchema>;

export const ThreadSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  itemId: UlidSchema,
  segment: z
    .object({
      start: z.number().int().min(0),
      end: z.number().int().min(1)
    })
    .nullable()
    .default(null),
  comments: z.array(CommentSchema).default([]),
  doneAt: IsoTimestampSchema.nullable().optional(),
  /** Picked for the guideline; `version` is set once it is published there. */
  rule: z.object({ version: z.number().int().min(1).nullable() }).nullable().optional(),
  createdAt: IsoTimestampSchema
});
export type Thread = z.infer<typeof ThreadSchema>;

export const MetricRunSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  definitionId: UlidSchema,
  dataHash: z.string().min(1),
  seed: z.number().int(),
  value: z.union([
    z.object({ defined: z.literal(true), estimate: z.number().finite(), n: z.number().int().min(0) }),
    z.object({ defined: z.literal(false), reason: z.string().min(1), n: z.number().int().min(0) })
  ]),
  ci: z.tuple([z.number().finite(), z.number().finite()]).nullable(),
  engineVersion: z.string().min(1),
  createdAt: IsoTimestampSchema
});
export type MetricRun = z.infer<typeof MetricRunSchema>;

export const AgentTokenSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  name: z.string().min(1),
  tokenHash: z.string().min(1),
  scopes: z.array(z.enum(["read_items", "suggest", "read_results", "create_project"])),
  expiresAt: IsoTimestampSchema,
  revokedAt: IsoTimestampSchema.nullable().default(null),
  createdAt: IsoTimestampSchema
});
export type AgentToken = z.infer<typeof AgentTokenSchema>;

export const AgentSuggestionSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  itemId: UlidSchema,
  agentTokenId: UlidSchema,
  itemHash: z.string().min(1),
  guidelineVersion: z.number().int().min(1),
  payload: z.array(AnswerPayloadSchema),
  confidence: z.number().min(0).max(1).nullable().default(null),
  createdAt: IsoTimestampSchema
});
export type AgentSuggestion = z.infer<typeof AgentSuggestionSchema>;

export const ImportRecipeSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  version: z.number().int().min(1),
  columnFingerprint: z.string().min(1),
  fields: z.array(
    z.object({
      column: z.string().min(1),
      dataType: z.string().min(1),
      role: z.string().min(1),
      options: z.record(z.string(), z.unknown()).default({})
    })
  ),
  design: z.string().min(1),
  createdAt: IsoTimestampSchema
});
export type ImportRecipe = z.infer<typeof ImportRecipeSchema>;

export const QuarantineRowSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  rowIndex: z.number().int().min(0),
  raw: z.record(z.string(), z.unknown()),
  reason: z.string().min(1),
  resolved: z.boolean().default(false),
  createdAt: IsoTimestampSchema
});
export type QuarantineRow = z.infer<typeof QuarantineRowSchema>;

export const InvitationSchema = z.object({
  id: UlidSchema,
  projectId: UlidSchema,
  email: z.string().email().nullable(),
  role: RoleSchema,
  tokenHash: z.string().min(1),
  expiresAt: IsoTimestampSchema,
  acceptedAt: IsoTimestampSchema.nullable().default(null),
  revokedAt: IsoTimestampSchema.nullable().default(null),
  createdAt: IsoTimestampSchema
});
export type Invitation = z.infer<typeof InvitationSchema>;

export const LoginChallengeSchema = z.object({
  id: ServerGeneratedIdSchema,
  emailHash: z.string().min(1),
  tokenHash: z.string().min(1),
  codeHash: z.string().min(1),
  attempts: z.number().int().min(0),
  expiresAt: IsoTimestampSchema,
  usedAt: IsoTimestampSchema.nullable()
});
export type LoginChallenge = z.infer<typeof LoginChallengeSchema>;

export const SessionSchema = z.object({
  id: ServerGeneratedIdSchema,
  userId: z.string().min(1),
  createdAt: IsoTimestampSchema,
  lastSeenAt: IsoTimestampSchema,
  deviceLabel: z.string(),
  areaHint: z.string().nullable(),
  authMethod: z.enum(["password", "magic_link", "otp", "passkey", "sso"]),
  aal: z.union([z.literal(1), z.literal(2)]),
  revokedAt: IsoTimestampSchema.nullable()
});
export type Session = z.infer<typeof SessionSchema>;

export const RecoveryCodeSchema = z.object({
  id: UlidSchema,
  userId: z.string().min(1),
  codeHash: z.string().min(1),
  usedAt: IsoTimestampSchema.nullable()
});
export type RecoveryCode = z.infer<typeof RecoveryCodeSchema>;

export const AuthPolicySchema = z.object({
  id: UlidSchema,
  inviteOnly: z.boolean().default(true),
  allowedDomains: z.array(z.string()).default([]),
  requireTotpForAdmin: z.boolean().default(true),
  annotatorIdleMinutes: z.number().int().positive().default(1440),
  annotatorMaxDays: z.number().int().positive().default(30),
  adminIdleMinutes: z.number().int().positive().default(30),
  adminMaxHours: z.number().int().positive().default(12)
});
export type AuthPolicy = z.infer<typeof AuthPolicySchema>;

export const ActivityEventSchema = z.object({
  id: ServerGeneratedIdSchema,
  at: IsoTimestampSchema,
  actorId: z.string().nullable(),
  actorLabel: z.string(),
  actorRole: z.union([RoleSchema, z.literal("agent"), z.literal("system")]).nullable(),
  category: z.enum(["auth", "account", "data", "annotation", "settings", "access"]),
  action: z.string().min(1),
  targetType: z.string().nullable(),
  targetId: z.string().nullable(),
  projectId: UlidSchema.nullable(),
  result: z.enum(["ok", "failed", "denied"]),
  reason: z.string().nullable(),
  sessionId: ServerGeneratedIdSchema.nullable(),
  deviceLabel: z.string().nullable(),
  networkPrefix: z.string().nullable(),
  networkHash: z.string().nullable(),
  areaHint: z.string().nullable(),
  requestId: z.string().nullable(),
  prevHash: z.string(),
  hash: z.string().min(1)
});
export type ActivityEvent = z.infer<typeof ActivityEventSchema>;
