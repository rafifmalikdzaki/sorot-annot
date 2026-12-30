import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  createId,
  extractQuote,
  type AnswerPayload
} from "@sorot/core";
import { instantiateTemplate } from "@sorot/template";
import {
  exportSorotJson,
  importSorotJson,
  type SorotBundle
} from "../src/index.js";

const ULID_CHARS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const arbUlid = fc
  .array(fc.integer({ min: 0, max: ULID_CHARS.length - 1 }), {
    minLength: 26,
    maxLength: 26
  })
  .map((idxs) => idxs.map((i) => ULID_CHARS[i]!).join(""));

const arbSafeNum = fc.double({ min: 2, max: 1000, noNaN: true, noDefaultInfinity: true }).map((n) =>
  Math.round(n * 100) / 100
);

const arbUnicodeText = fc.oneof(
  fc.constant("Wifi kampus 📶 lambat sekali di ruang A1"),
  fc.constant("Halo 😀 e\u0301 dunia\t\"kutip\";baris\nbaru"),
  fc.string({ minLength: 4, maxLength: 60 })
);

function arbPayloadForText(text: string): fc.Arbitrary<AnswerPayload> {
  const cps = Array.from(text);
  const len = Math.max(cps.length, 1);

  const arbSpan: fc.Arbitrary<AnswerPayload> = fc
    .tuple(
      fc.integer({ min: 0, max: Math.max(0, len - 1) }),
      fc.integer({ min: 1, max: len })
    )
    .filter(([a, b]) => b > a)
    .map(([start, end]) => ({
      type: "span" as const,
      id: "sp1",
      label: "PER",
      start,
      end,
      quote: extractQuote(text, start, end)
    }));

  const arbClass: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "class" as const,
    label: "positif"
  });

  const arbScale: fc.Arbitrary<AnswerPayload> = fc
    .integer({ min: 1, max: 5 })
    .map((value) => ({ type: "scale" as const, name: "similarity", value }));

  const arbRelation: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "relation" as const,
    id: "rel1",
    from: "sp1",
    to: "sp2",
    label: "works_at"
  });

  const arbBBox: fc.Arbitrary<AnswerPayload> = fc
    .tuple(arbSafeNum, arbSafeNum, arbSafeNum, arbSafeNum)
    .map(([x, y, w, h]) => ({ type: "bbox" as const, id: "b1", label: "car", x, y, w, h }));

  const arbOBB: fc.Arbitrary<AnswerPayload> = fc
    .tuple(arbSafeNum, arbSafeNum, arbSafeNum, arbSafeNum, fc.integer({ min: -180, max: 180 }))
    .map(([cx, cy, w, h, angle]) => ({
      type: "obb" as const,
      id: "o1",
      label: "ship",
      cx,
      cy,
      w,
      h,
      angle
    }));

  const arbPolygon: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "polygon" as const,
    id: "poly1",
    label: "building",
    rings: [
      [[0, 0], [50, 0], [50, 50], [0, 50]],
      [[10, 10], [20, 10], [20, 20], [10, 20]]
    ]
  });

  const arbRegion: fc.Arbitrary<AnswerPayload> = fc.boolean().map((unreadable) => ({
    type: "region" as const,
    id: "reg1",
    shape: { kind: "bbox" as const, x: 1, y: 2, w: 30, h: 12 },
    text: unreadable ? "" : "Rp 50.000",
    kind: "line",
    order: 1,
    unreadable
  }));

  const arbText: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "text" as const,
    name: "caption",
    text: "Kucing di kursi",
    links: [{ start: 0, end: 6, regionId: "b1" }],
    origin: "human" as const
  });

  const arbQA: fc.Arbitrary<AnswerPayload> = fc.boolean().map((unanswerable) => ({
    type: "qa" as const,
    id: "qa1",
    question: "Apa warnanya?",
    answer: unanswerable ? "" : "Merah",
    unanswerable,
    evidence: { kind: "region" as const, regionId: "b1" }
  }));

  const arbPrefer: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "prefer" as const,
    choice: 0 as const,
    reason: "better" as const,
    marks: [],
    rubric: { accurate: true },
    note: "Jelas",
    displayOrder: [1, 0] as [number, number]
  });

  const arbRank: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "rank" as const,
    order: [2, 0, 1]
  });

  const arbReply: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "reply" as const,
    text: "Siap, terima kasih."
  });

  const arbTurn: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "turn" as const,
    index: 0,
    label: "helpful"
  });

  const arbLink: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "link" as const,
    id: "lk1",
    from: "reg1",
    to: "reg2",
    label: "kv"
  });

  const arbFields: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "fields" as const,
    entries: { total: { value: "50000", box: { x: 1, y: 2, w: 20, h: 10 } } }
  });

  const arbTree: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "tree" as const,
    label: "wifi",
    path: ["fasilitas", "wifi"]
  });

  const arbKeypoints: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "keypoints" as const,
    id: "kp1",
    label: "person",
    points: [[10, 20, 2], [30, 40, 1], [0, 0, 0]] as [number, number, 0 | 1 | 2][]
  });

  const arbMask: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "mask" as const,
    id: "m1",
    label: "objek",
    width: 4,
    height: 3,
    counts: [5, 4, 3]
  });

  const arbSegment: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "segment" as const,
    id: "seg1",
    start: 0.5,
    end: 2.25,
    speaker: "S1",
    text: "Halo"
  });

  const arbEvent: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "event" as const,
    id: "ev1",
    at: 1.5,
    label: "peak",
    channel: 0
  });

  const arbTrack: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "track" as const,
    id: "tr1",
    label: "person",
    keys: [
      { f: 0, x: 1, y: 1, w: 10, h: 20 },
      { f: 5, x: 5, y: 2, w: 10, h: 20 }
    ],
    off: [[2, 3]] as [number, number][]
  });

  const arbContour: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "contour" as const,
    id: "ct1",
    label: "roi",
    keys: [
      { z: 1, points: [[0, 0], [5, 0], [5, 5]] as [number, number][] },
      { z: 2, points: [[1, 1], [6, 1], [6, 6]] as [number, number][] }
    ]
  });

  const arbCuboid: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "cuboid" as const,
    id: "cb1",
    label: "car",
    x: 1,
    y: 2,
    z: 0.5,
    l: 4.1,
    w: 1.8,
    h: 1.5,
    yaw: 0.25
  });

  const arbPages: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "pages" as const,
    id: "pg1",
    label: "heading",
    page: 1,
    start: 0,
    end: 5
  });

  const arbTags: fc.Arbitrary<AnswerPayload> = fc.constant({
    type: "sample_tags" as const,
    values: { faculty: "FILKOM", flags: ["a", "b"] }
  });

  return fc.oneof(
    arbSpan,
    arbClass,
    arbScale,
    arbRelation,
    arbBBox,
    arbOBB,
    arbPolygon,
    arbRegion,
    arbText,
    arbQA,
    arbPrefer,
    arbRank,
    arbReply,
    arbTurn,
    arbLink,
    arbFields,
    arbTree,
    arbKeypoints,
    arbMask,
    arbSegment,
    arbEvent,
    arbTrack,
    arbContour,
    arbCuboid,
    arbPages,
    arbTags
  );
}

const arbBundle: fc.Arbitrary<SorotBundle> = fc
  .tuple(arbUlid, arbUlid, arbUlid, arbUlid, arbUlid, arbUnicodeText)
  .chain(([wsId, projId, itemId, revId, decId, text]) =>
    fc.array(arbPayloadForText(text), { minLength: 1, maxLength: 5 }).map((payload) => {
      const now = "2026-12-30T07:00:00.000Z";
      return {
        format_version: 1 as const,
        position_unit: "unicode_code_point" as const,
        exportedAt: now,
        workspace: { id: wsId, name: "Lab AI", createdAt: now },
        project: {
          id: projId,
          workspaceId: wsId,
          name: "Skripsi NLP",
          description: "Uji round-trip",
          locale: "id" as const,
          blindMode: true,
          annotatorsPerItem: 2,
          activeLabelSetVersion: 1,
          activeGuidelineVersion: 1,
          templateVersion: 1,
          createdAt: now,
          archivedAt: null
        },
        template: instantiateTemplate("sentiment", "id"),
        members: [],
        labelSetVersions: [],
        guidelineVersions: [],
        items: [
          {
            id: itemId,
            projectId: projId,
            externalId: "row-1",
            content: { text },
            hash: "sha256:abc",
            batch: "batch-1",
            group: null,
            page: null,
            sourceRef: null,
            datasetTags: { faculty: "FILKOM" },
            inAgreementSet: true,
            createdAt: now
          }
        ],
        assignments: [],
        revisions: [
          {
            id: revId,
            projectId: projId,
            itemId,
            actorId: "ann-1",
            parentId: null,
            kind: "submit" as const,
            labelSetVersion: 1,
            guidelineVersion: 1,
            seconds: 10,
            payload,
            flags: [],
            submittedAt: now,
            createdAt: now
          }
        ],
        decisions: [
          {
            id: decId,
            projectId: projId,
            itemId,
            reviewerId: "rev-1",
            segment: null,
            labelId: "positif",
            action: "approve" as const,
            reason: "Cocok",
            createdAt: now
          }
        ],
        sampleFieldRevisions: [],
        threads: [],
        importRecipes: [],
        quarantineRows: []
      };
    })
  );

describe(".sorot.json lossless export -> import round-trip", () => {
  it("is deeply identical across 1,000 random cases (Stage 1 exit criterion)", () => {
    fc.assert(
      fc.property(arbBundle, (bundle) => {
        const raw = exportSorotJson(bundle);
        const imported = importSorotJson(raw);
        expect(imported.brokenQuotes).toHaveLength(0);
        expect(imported.bundle).toEqual(bundle);
      }),
      { numRuns: 1000 }
    );
  });

  it("flags broken quotes on import without silently shifting offsets", () => {
    const now = "2026-12-30T07:00:00.000Z";
    const wsId = createId();
    const projId = createId();
    const itemId = createId();
    const revId = createId();

    const bundle: SorotBundle = {
      format_version: 1,
      position_unit: "unicode_code_point",
      exportedAt: now,
      workspace: { id: wsId, name: "Lab", createdAt: now },
      project: {
        id: projId,
        workspaceId: wsId,
        name: "Test",
        description: "",
        locale: "id",
        blindMode: true,
        annotatorsPerItem: 2,
        activeLabelSetVersion: 1,
        activeGuidelineVersion: 1,
        templateVersion: 1,
        createdAt: now,
        archivedAt: null
      },
      template: instantiateTemplate("highlight", "id"),
      members: [],
      labelSetVersions: [],
      guidelineVersions: [],
      items: [
        {
          id: itemId,
          projectId: projId,
          externalId: null,
          content: { text: "Teks sudah berubah" },
          hash: "h1",
          batch: "default",
          group: null,
          page: null,
          sourceRef: null,
          datasetTags: {},
          inAgreementSet: true,
          createdAt: now
        }
      ],
      assignments: [],
      revisions: [
        {
          id: revId,
          projectId: projId,
          itemId,
          actorId: "a1",
          parentId: null,
          kind: "submit",
          labelSetVersion: 1,
          guidelineVersion: 1,
          seconds: 5,
          payload: [
            { type: "span", id: "s1", label: "PER", start: 0, end: 4, quote: "Budi" }
          ],
          flags: [],
          submittedAt: now,
          createdAt: now
        }
      ],
      decisions: [],
      sampleFieldRevisions: [],
      threads: [],
      importRecipes: [],
      quarantineRows: []
    };

    const raw = exportSorotJson(bundle);
    const res = importSorotJson(raw);
    expect(res.brokenQuotes).toHaveLength(1);
    expect(res.brokenQuotes[0]?.expected).toBe("Budi");
    expect(res.brokenQuotes[0]?.actual).toBe("Teks");
    // Offsets were NOT silently shifted
    const span = res.bundle.revisions[0]?.payload[0];
    expect(span?.type === "span" && span.start).toBe(0);
    expect(span?.type === "span" && span.end).toBe(4);
  });
});
