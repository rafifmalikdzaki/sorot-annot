import { describe, expect, it } from "vitest";
import { segmentSpans } from "../src/segmentation.js";

describe("segmentSpans", () => {
  it("detects agree, label disagreement, boundary disagreement, and partial coverage", () => {
    const text = "Wifi kampus lambat sekali";
    // "Wifi kampus" = 0..11, "Wifi" = 0..4, "lambat" = 12..18, "sekali" = 19..25
    const segments = segmentSpans(text, [
      { annotatorId: "a1", label: "ISSUE", start: 0, end: 11 }, // Wifi kampus
      { annotatorId: "a2", label: "ISSUE", start: 0, end: 4 },  // Wifi (boundary diff on " kampus")
      { annotatorId: "a1", label: "NEG", start: 12, end: 18 },  // lambat
      { annotatorId: "a2", label: "POS", start: 12, end: 18 },  // lambat (label diff)
      { annotatorId: "a1", label: "INT", start: 19, end: 25 }   // sekali (partial, no adjacent agree)
    ], ["a1", "a2"]);

    const wifi = segments.find((s) => s.text === "Wifi");
    expect(wifi?.kind).toBe("agree");

    const kampus = segments.find((s) => s.text === " kampus");
    expect(kampus?.kind).toBe("boundary");

    const lambat = segments.find((s) => s.text === "lambat");
    expect(lambat?.kind).toBe("label");

    const sekali = segments.find((s) => s.text === "sekali");
    expect(sekali?.kind).toBe("partial");
  });

  it("handles Unicode emoji code points and nested spans", () => {
    const text = "😀Halo";
    const segments = segmentSpans(
      text,
      [
        { annotatorId: "a1", label: "A", start: 0, end: 5 },
        { annotatorId: "a2", label: "A", start: 1, end: 5 }
      ],
      ["a1", "a2"]
    );
    expect(segments[0]?.text).toBe("😀");
    expect(segments[0]?.kind).toBe("boundary");
    expect(segments[1]?.text).toBe("Halo");
    expect(segments[1]?.kind).toBe("agree");
  });
});
