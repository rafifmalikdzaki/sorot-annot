import { describe, expect, it } from "vitest";
import {
  ANSWER_PAYLOAD_TYPES,
  AnswerPayloadSchema,
  type AnswerPayload
} from "../src/payloads.js";

describe("AnswerPayloadSchema (all 26 answer types)", () => {
  it("lists all 26 answer payload types", () => {
    expect(ANSWER_PAYLOAD_TYPES).toHaveLength(26);
  });

  it("accepts a valid payload for every one of the 26 types", () => {
    const samples: AnswerPayload[] = [
      { type: "span", id: "s1", label: "PER", start: 0, end: 4, quote: "Budi" },
      { type: "class", label: "positif" },
      { type: "scale", name: "similarity", value: 4 },
      { type: "relation", id: "r1", from: "s1", to: "s2", label: "works_at" },
      { type: "bbox", id: "b1", label: "car", x: 10, y: 20, w: 50, h: 40 },
      { type: "obb", id: "o1", label: "ship", cx: 50, cy: 60, w: 40, h: 20, angle: 45 },
      {
        type: "polygon",
        id: "p1",
        label: "building",
        rings: [
          [[0, 0], [100, 0], [100, 100], [0, 100]],
          [[20, 20], [40, 20], [40, 40], [20, 40]]
        ]
      },
      {
        type: "region",
        id: "reg1",
        shape: { kind: "bbox", x: 5, y: 5, w: 80, h: 20 },
        text: "Total Rp 50.000",
        kind: "line",
        order: 1,
        unreadable: false
      },
      {
        type: "text",
        name: "caption",
        text: "Seekor kucing duduk di kursi",
        links: [{ start: 7, end: 13, regionId: "b1" }],
        origin: "human"
      },
      {
        type: "qa",
        id: "qa1",
        question: "Apa warna mobil?",
        answer: "Merah",
        unanswerable: false,
        evidence: { kind: "region", regionId: "b1" }
      },
      {
        type: "prefer",
        choice: 0,
        reason: "better",
        marks: [],
        rubric: { clarity: true },
        note: "Lebih akurat",
        displayOrder: [1, 0]
      },
      { type: "rank", order: [1, 0, 2] },
      { type: "reply", text: "Terima kasih atas pertanyaannya.", origin: "human" },
      { type: "turn", index: 0, label: "helpful" },
      { type: "link", id: "l1", from: "reg1", to: "reg2", label: "key_value" },
      {
        type: "fields",
        entries: {
          total: { value: "50000", box: { x: 10, y: 20, w: 40, h: 15 } },
          merchant: { value: "Warung Kopi" }
        }
      },
      { type: "tree", label: "kucing", path: ["hewan", "mamalia", "kucing"] },
      {
        type: "keypoints",
        id: "kp1",
        label: "person",
        points: [
          [10, 20, 2],
          [30, 40, 1],
          [0, 0, 0]
        ]
      },
      { type: "mask", id: "m1", label: "road", width: 4, height: 3, counts: [5, 4, 3] },
      {
        type: "segment",
        id: "seg1",
        start: 1.25,
        end: 3.75,
        label: "speech",
        speaker: "S1",
        channel: 0,
        text: "Halo dunia"
      },
      { type: "event", id: "ev1", at: 4.5, label: "peak", channel: 0 },
      {
        type: "track",
        id: "tr1",
        label: "person",
        keys: [
          { f: 0, x: 10, y: 10, w: 20, h: 40 },
          { f: 10, x: 30, y: 12, w: 20, h: 40 }
        ],
        off: [[4, 6]]
      },
      {
        type: "contour",
        id: "ct1",
        label: "tumor",
        keys: [
          { z: 10, points: [[0, 0], [10, 0], [10, 10]] },
          { z: 12, points: [[1, 1], [11, 1], [11, 11]] }
        ]
      },
      { type: "cuboid", id: "cb1", label: "car", x: 1, y: 2, z: 0.5, l: 4.2, w: 1.8, h: 1.5, yaw: 0.3 },
      { type: "pages", id: "pg1", label: "heading", page: 1, start: 0, end: 12 },
      { type: "sample_tags", values: { faculty: "FILKOM", topics: ["nlp", "cv"] } }
    ];

    expect(samples).toHaveLength(26);
    for (const sample of samples) {
      const res = AnswerPayloadSchema.safeParse(sample);
      expect(res.success, `Failed for type=${sample.type}`).toBe(true);
    }
  });

  it("enforces domain invariants on invalid payloads", () => {
    // span end <= start
    expect(
      AnswerPayloadSchema.safeParse({
        type: "span",
        id: "s1",
        label: "PER",
        start: 5,
        end: 5,
        quote: ""
      }).success
    ).toBe(false);

    // bbox smaller than 2px or negative size
    expect(
      AnswerPayloadSchema.safeParse({
        type: "bbox",
        id: "b1",
        label: "car",
        x: 0,
        y: 0,
        w: 0,
        h: 10
      }).success
    ).toBe(false);

    // unreadable OCR region must have empty text
    expect(
      AnswerPayloadSchema.safeParse({
        type: "region",
        id: "r1",
        shape: { kind: "bbox", x: 0, y: 0, w: 10, h: 10 },
        text: "guessed",
        kind: "word",
        order: 1,
        unreadable: true
      }).success
    ).toBe(false);

    // unanswerable QA must have empty answer
    expect(
      AnswerPayloadSchema.safeParse({
        type: "qa",
        id: "q1",
        question: "Siapa?",
        answer: "Budi",
        unanswerable: true
      }).success
    ).toBe(false);

    // mask RLE counts sum must equal width * height
    expect(
      AnswerPayloadSchema.safeParse({
        type: "mask",
        id: "m1",
        label: "road",
        width: 4,
        height: 3,
        counts: [5, 4]
      }).success
    ).toBe(false);

    // tree label must equal last path element
    expect(
      AnswerPayloadSchema.safeParse({
        type: "tree",
        label: "anjing",
        path: ["hewan", "kucing"]
      }).success
    ).toBe(false);

    // contour slices must have equal point counts
    expect(
      AnswerPayloadSchema.safeParse({
        type: "contour",
        id: "c1",
        label: "organ",
        keys: [
          { z: 1, points: [[0, 0], [1, 0], [1, 1]] },
          { z: 2, points: [[0, 0], [1, 0], [1, 1], [0, 1]] }
        ]
      }).success
    ).toBe(false);

    // cuboid zero dimensions rejected
    expect(
      AnswerPayloadSchema.safeParse({
        type: "cuboid",
        id: "cb1",
        label: "car",
        x: 0,
        y: 0,
        z: 0,
        l: 0,
        w: 2,
        h: 1.5,
        yaw: 0
      }).success
    ).toBe(false);
  });
});
