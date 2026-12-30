import { describe, expect, it } from "vitest";
import { createId } from "@sorot/core";
import { instantiateTemplate } from "@sorot/template";
import {
  buildCocoJson,
  buildDpoPreferencesJsonl,
  buildFunsdJson,
  buildPaddleOcrExport,
  buildPageXml,
  buildPascalVocXml,
  buildSquad2Json,
  buildTrlChatJsonl,
  buildYoloExport,
  type SorotBundle
} from "../src/index.js";

function makeMultimodalBundle(): SorotBundle {
  const now = "2026-12-30T07:00:00.000Z";
  const wsId = createId();
  const pId = createId();
  const i1 = createId();
  const i2 = createId();

  return {
    format_version: 1,
    position_unit: "unicode_code_point",
    exportedAt: now,
    workspace: { id: wsId, name: "Lab", createdAt: now },
    project: {
      id: pId,
      workspaceId: wsId,
      name: "MM",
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
    template: instantiateTemplate("object_boxes", "id"),
    members: [],
    labelSetVersions: [],
    guidelineVersions: [],
    items: [
      {
        id: i1,
        projectId: pId,
        externalId: "1",
        content: {
          image: "img1.jpg",
          width: 100,
          height: 100,
          text: "Malang berada di Jawa Timur",
          instruction: "Pilih jawaban lebih baik",
          responses: ["Bagus", "Buruk"]
        },
        hash: "h1",
        batch: "b",
        group: null,
        page: null,
        sourceRef: null,
        datasetTags: {},
        inAgreementSet: true,
        createdAt: now
      },
      {
        id: i2,
        projectId: pId,
        externalId: "2",
        content: { image: "empty.jpg", width: 100, height: 100, responses: ["A", "B"] },
        hash: "h2",
        batch: "b",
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
        id: createId(),
        projectId: pId,
        itemId: i1,
        actorId: "a1",
        parentId: null,
        kind: "submit",
        labelSetVersion: 1,
        guidelineVersion: 1,
        seconds: 10,
        payload: [
          { type: "bbox", id: "b1", label: "car", x: 10, y: 10, w: 40, h: 20 },
          { type: "region", id: "r1", shape: { kind: "bbox", x: 0, y: 0, w: 20, h: 10 }, text: "", kind: "line", order: 1, unreadable: true },
          { type: "prefer", choice: 0, reason: "better", marks: [], rubric: {}, note: "", displayOrder: [1, 0] },
          { type: "qa", id: "q1", question: "Di mana Malang?", answer: "jawaban tidak persis", unanswerable: false }
        ],
        flags: [],
        submittedAt: now,
        createdAt: now
      },
      {
        id: createId(),
        projectId: pId,
        itemId: i2,
        actorId: "a1",
        parentId: null,
        kind: "submit",
        labelSetVersion: 1,
        guidelineVersion: 1,
        seconds: 5,
        payload: [
          { type: "prefer", choice: null, reason: "tie", marks: [], rubric: {}, note: "sama", displayOrder: [0, 1] }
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
}

describe("Stage 6b multimodal exports", () => {
  it("exports COCO, YOLO (no path key + empty label file), Pascal VOC, TRL chat, DPO (excludes ties), FUNSD, PaddleOCR (###), PAGE XML 2019, and SQuAD 2", () => {
    const b = makeMultimodalBundle();

    const coco = JSON.parse(buildCocoJson(b).files[0]!.content) as { images: unknown[]; annotations: unknown[] };
    expect(coco.images).toHaveLength(2);
    expect(coco.annotations).toHaveLength(1);

    const yolo = buildYoloExport(b, { flipIdx: [0, 2, 1] });
    const yaml = yolo.files.find((f) => f.name === "data.yaml")!.content;
    expect(yaml).not.toContain("path:");
    expect(yaml).toContain("flip_idx: [0, 2, 1]");
    const emptyLabel = yolo.files.find((f) => f.name === "labels/empty.txt")!;
    expect(emptyLabel.content).toBe("");

    expect(buildPascalVocXml("img1.jpg", 100, 100, [{ label: "car", x: 1, y: 2, w: 10, h: 20 }])).toContain("<bndbox>");
    expect(buildTrlChatJsonl(b).files[0]!.content).toContain('"type":"image"');

    const dpo = buildDpoPreferencesJsonl(b);
    expect(dpo.stats.rowCount).toBe(1);
    expect(dpo.losses[0]?.count).toBe(1);

    expect(buildPaddleOcrExport(b).files[0]!.content).toContain("###");
    expect(buildFunsdJson(b).files[0]!.name).toBe("funsd.json");
    expect(buildPageXml("a.png", 100, 100, [{ id: "r1", text: "hi", unreadable: false, x: 0, y: 0, w: 10, h: 10 }])).toContain("2019-07-15");

    const squad = buildSquad2Json(b);
    expect(squad.losses.some((l) => l.kind === "squad_unaligned_answer" && l.count === 1)).toBe(true);
  });
});
