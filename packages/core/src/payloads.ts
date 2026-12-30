import { z } from "zod";

export const ANSWER_PAYLOAD_TYPES = [
  "span",
  "class",
  "scale",
  "relation",
  "bbox",
  "obb",
  "polygon",
  "region",
  "text",
  "qa",
  "prefer",
  "rank",
  "reply",
  "turn",
  "link",
  "fields",
  "tree",
  "keypoints",
  "mask",
  "segment",
  "event",
  "track",
  "contour",
  "cuboid",
  "pages",
  "sample_tags"
] as const;

export type AnswerPayloadType = (typeof ANSWER_PAYLOAD_TYPES)[number];

export const AnnotationOriginSchema = z.enum(["human", "model", "color", "sam"]);
export type AnnotationOrigin = z.infer<typeof AnnotationOriginSchema>;

const Point2DSchema = z.tuple([z.number().finite(), z.number().finite()]);
const BoxRectSchema = z.object({
  x: z.number().finite().min(0),
  y: z.number().finite().min(0),
  w: z.number().finite().min(2),
  h: z.number().finite().min(2)
});

export const SpanPayloadSchema = z
  .object({
    type: z.literal("span"),
    id: z.string().min(1),
    label: z.string().min(1),
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    quote: z.string().min(1),
    /** Redaction projects: hide this span, or keep it visible. */
    action: z.enum(["mask", "retain"]).optional(),
    origin: AnnotationOriginSchema.optional()
  })
  .refine((v) => v.end > v.start, { message: "span end must be greater than start" });

export const ClassPayloadSchema = z
  .object({
    type: z.literal("class"),
    /** Which question this answers, when a task asks more than one. */
    name: z.string().min(1).optional(),
    label: z.string().min(1),
    path: z.array(z.string().min(1)).min(1).max(6).optional(),
    origin: AnnotationOriginSchema.optional()
  })
  .refine((v) => !v.path || v.path[v.path.length - 1] === v.label, {
    message: "class label must match last path element"
  });

export const ScalePayloadSchema = z.object({
  type: z.literal("scale"),
  name: z.string().min(1),
  value: z.number().finite(),
  origin: AnnotationOriginSchema.optional()
});

export const RelationPayloadSchema = z.object({
  type: z.literal("relation"),
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().min(1),
  origin: AnnotationOriginSchema.optional()
});

export const BBoxPayloadSchema = z.object({
  type: z.literal("bbox"),
  id: z.string().min(1),
  label: z.string().min(1),
  x: z.number().finite().min(0),
  y: z.number().finite().min(0),
  w: z.number().finite().min(2),
  h: z.number().finite().min(2),
  origin: AnnotationOriginSchema.optional()
});

export const OBBPayloadSchema = z.object({
  type: z.literal("obb"),
  id: z.string().min(1),
  label: z.string().min(1),
  cx: z.number().finite().min(0),
  cy: z.number().finite().min(0),
  w: z.number().finite().min(2),
  h: z.number().finite().min(2),
  angle: z.number().finite(),
  origin: AnnotationOriginSchema.optional()
});

export const PolygonPayloadSchema = z.object({
  type: z.literal("polygon"),
  id: z.string().min(1),
  label: z.string().min(1),
  rings: z.array(z.array(Point2DSchema).min(3)).min(1),
  origin: AnnotationOriginSchema.optional()
});

const RegionShapeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("bbox"),
    x: z.number().finite().min(0),
    y: z.number().finite().min(0),
    w: z.number().finite().min(2),
    h: z.number().finite().min(2)
  }),
  z.object({
    kind: z.literal("obb"),
    cx: z.number().finite().min(0),
    cy: z.number().finite().min(0),
    w: z.number().finite().min(2),
    h: z.number().finite().min(2),
    angle: z.number().finite()
  }),
  z.object({
    kind: z.literal("polygon"),
    rings: z.array(z.array(Point2DSchema).min(3)).min(1)
  })
]);

export const RegionPayloadSchema = z
  .object({
    type: z.literal("region"),
    id: z.string().min(1),
    shape: RegionShapeSchema,
    text: z.string(),
    kind: z.string().min(1),
    order: z.number().int().min(1),
    unreadable: z.boolean(),
    origin: AnnotationOriginSchema.optional()
  })
  .refine((v) => !v.unreadable || v.text === "", {
    message: "unreadable region must have empty text"
  });

export const TextLinkSchema = z
  .object({
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    regionId: z.string().min(1)
  })
  .refine((v) => v.end > v.start, { message: "text link end must be > start" });

export const TextPayloadSchema = z.object({
  type: z.literal("text"),
  name: z.string().min(1),
  text: z.string(),
  links: z.array(TextLinkSchema).default([]),
  origin: AnnotationOriginSchema.default("human"),
  initialDraft: z.string().optional()
});

const QAEvidenceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("region"), regionId: z.string().min(1) }),
  z
    .object({
      kind: z.literal("span"),
      start: z.number().int().min(0),
      end: z.number().int().min(1)
    })
    .refine((v) => v.end > v.start, { message: "evidence span end must be > start" })
]);

export const QAPayloadSchema = z
  .object({
    type: z.literal("qa"),
    id: z.string().min(1),
    question: z.string().min(1),
    answer: z.string(),
    unanswerable: z.boolean(),
    evidence: QAEvidenceSchema.optional(),
    origin: AnnotationOriginSchema.optional()
  })
  .refine((v) => !v.unanswerable || v.answer === "", {
    message: "unanswerable QA must have empty answer"
  });

const PreferMarkSchema = z
  .object({
    responseIndex: z.number().int().min(0),
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    reason: z.string().min(1)
  })
  .refine((v) => v.end > v.start, { message: "mark end must be > start" });

export const PreferPayloadSchema = z
  .object({
    type: z.literal("prefer"),
    choice: z.union([z.literal(0), z.literal(1), z.null()]),
    reason: z.enum(["better", "tie", "both_bad"]),
    marks: z.array(PreferMarkSchema).default([]),
    rubric: z.record(z.string(), z.union([z.boolean(), z.number(), z.string()])).default({}),
    note: z.string().default(""),
    displayOrder: z.tuple([z.number().int().min(0), z.number().int().min(0)])
  })
  .refine(
    (v) =>
      (v.reason === "better" && (v.choice === 0 || v.choice === 1)) ||
      ((v.reason === "tie" || v.reason === "both_bad") && v.choice === null),
    { message: "choice must be 0|1 for better, and null for tie/both_bad" }
  );

export const RankPayloadSchema = z
  .object({
    type: z.literal("rank"),
    order: z.array(z.number().int().min(0)).min(2)
  })
  .refine((v) => new Set(v.order).size === v.order.length, {
    message: "rank order must contain unique indices"
  });

export const ReplyPayloadSchema = z.object({
  type: z.literal("reply"),
  text: z.string(),
  origin: AnnotationOriginSchema.optional(),
  initialDraft: z.string().optional()
});

export const TurnPayloadSchema = z.object({
  type: z.literal("turn"),
  index: z.number().int().min(0),
  label: z.string().min(1)
});

export const LinkPayloadSchema = z.object({
  type: z.literal("link"),
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().min(1)
});

export const FieldsPayloadSchema = z.object({
  type: z.literal("fields"),
  entries: z.record(
    z.string(),
    z.object({
      value: z.string(),
      box: BoxRectSchema.optional()
    })
  )
});

export const TreePayloadSchema = z
  .object({
    type: z.literal("tree"),
    label: z.string().min(1),
    path: z.array(z.string().min(1)).min(1).max(6)
  })
  .refine((v) => v.path[v.path.length - 1] === v.label, {
    message: "tree label must equal last path element"
  });

const KeypointTripleSchema = z.tuple([
  z.number().finite().min(0),
  z.number().finite().min(0),
  z.union([z.literal(0), z.literal(1), z.literal(2)])
]);

export const KeypointsPayloadSchema = z.object({
  type: z.literal("keypoints"),
  id: z.string().min(1),
  label: z.string().min(1),
  points: z.array(KeypointTripleSchema).min(1),
  origin: AnnotationOriginSchema.optional()
});

export const MaskPayloadSchema = z
  .object({
    type: z.literal("mask"),
    id: z.string().min(1),
    label: z.string().min(1),
    width: z.number().int().min(1),
    height: z.number().int().min(1),
    counts: z.array(z.number().int().min(0)).min(1),
    origin: AnnotationOriginSchema.optional()
  })
  .refine((v) => v.counts.reduce((acc, c) => acc + c, 0) === v.width * v.height, {
    message: "mask RLE counts sum must equal width * height"
  });

export const SegmentPayloadSchema = z
  .object({
    type: z.literal("segment"),
    id: z.string().min(1),
    start: z.number().finite().min(0),
    end: z.number().finite(),
    label: z.string().min(1).optional(),
    speaker: z.string().min(1).optional(),
    channel: z.number().int().min(0).optional(),
    text: z.string().optional(),
    origin: AnnotationOriginSchema.optional()
  })
  .refine((v) => v.end > v.start, { message: "segment end must be > start" });

export const EventPayloadSchema = z.object({
  type: z.literal("event"),
  id: z.string().min(1),
  at: z.number().finite().min(0),
  label: z.string().min(1),
  channel: z.number().int().min(0).optional(),
  origin: AnnotationOriginSchema.optional()
});

const TrackKeySchema = z.object({
  f: z.number().int().min(0),
  x: z.number().finite().min(0),
  y: z.number().finite().min(0),
  w: z.number().finite().min(2),
  h: z.number().finite().min(2)
});

const OffRangeSchema = z
  .tuple([z.number().int().min(0), z.number().int().min(0)])
  .refine(([from, to]) => to >= from, { message: "off range end must be >= start" });

export const TrackPayloadSchema = z
  .object({
    type: z.literal("track"),
    id: z.string().min(1),
    label: z.string().min(1),
    keys: z.array(TrackKeySchema).min(1),
    off: z.array(OffRangeSchema).default([])
  })
  .refine(
    (v) => {
      for (let i = 1; i < v.keys.length; i += 1) {
        if ((v.keys[i]?.f ?? 0) <= (v.keys[i - 1]?.f ?? 0)) return false;
      }
      return true;
    },
    { message: "track keyframes must be strictly increasing by frame index f" }
  );

const ContourKeySchema = z.object({
  z: z.number().int().min(0),
  points: z.array(Point2DSchema).min(3)
});

export const ContourPayloadSchema = z
  .object({
    type: z.literal("contour"),
    id: z.string().min(1),
    label: z.string().min(1),
    keys: z.array(ContourKeySchema).min(1)
  })
  .refine(
    (v) => {
      const expectedLen = v.keys[0]?.points.length ?? 0;
      return v.keys.every((k) => k.points.length === expectedLen);
    },
    { message: "all contour key slices must have the same number of points" }
  );

export const CuboidPayloadSchema = z.object({
  type: z.literal("cuboid"),
  id: z.string().min(1),
  label: z.string().min(1),
  x: z.number().finite(),
  y: z.number().finite(),
  z: z.number().finite(),
  l: z.number().finite().positive(),
  w: z.number().finite().positive(),
  h: z.number().finite().positive(),
  yaw: z.number().finite()
});

export const PagesPayloadSchema = z
  .object({
    type: z.literal("pages"),
    id: z.string().min(1),
    label: z.string().min(1),
    page: z.number().int().min(1),
    start: z.number().int().min(0).optional(),
    end: z.number().int().min(1).optional(),
    x: z.number().finite().min(0).optional(),
    y: z.number().finite().min(0).optional(),
    w: z.number().finite().min(1).optional(),
    h: z.number().finite().min(1).optional()
  })
  .refine(
    (v) => {
      const hasText = v.start !== undefined && v.end !== undefined && v.end > v.start;
      const hasBox =
        v.x !== undefined && v.y !== undefined && v.w !== undefined && v.h !== undefined;
      return hasText || hasBox;
    },
    { message: "pages payload must specify either valid text range (start,end) or box (x,y,w,h)" }
  );

export const SampleTagValueSchema = z.union([
  z.string(),
  z.number().finite(),
  z.array(z.string()),
  z.null()
]);

export const SampleTagsPayloadSchema = z.object({
  type: z.literal("sample_tags"),
  values: z.record(z.string(), SampleTagValueSchema)
});

export const AnswerPayloadSchema = z.discriminatedUnion("type", [
  SpanPayloadSchema,
  ClassPayloadSchema,
  ScalePayloadSchema,
  RelationPayloadSchema,
  BBoxPayloadSchema,
  OBBPayloadSchema,
  PolygonPayloadSchema,
  RegionPayloadSchema,
  TextPayloadSchema,
  QAPayloadSchema,
  PreferPayloadSchema,
  RankPayloadSchema,
  ReplyPayloadSchema,
  TurnPayloadSchema,
  LinkPayloadSchema,
  FieldsPayloadSchema,
  TreePayloadSchema,
  KeypointsPayloadSchema,
  MaskPayloadSchema,
  SegmentPayloadSchema,
  EventPayloadSchema,
  TrackPayloadSchema,
  ContourPayloadSchema,
  CuboidPayloadSchema,
  PagesPayloadSchema,
  SampleTagsPayloadSchema
]);

export type AnswerPayload = z.infer<typeof AnswerPayloadSchema>;
export type SpanPayload = z.infer<typeof SpanPayloadSchema>;
export type RelationPayload = z.infer<typeof RelationPayloadSchema>;
