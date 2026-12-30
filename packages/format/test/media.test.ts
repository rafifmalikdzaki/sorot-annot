import { describe, expect, it } from "vitest";
import {
  buildMotChallenge,
  buildOpenPCDet,
  buildPraatTextGrid,
  buildRttm,
  buildWebVtt
} from "../src/index.js";

describe("Stage 8 media format exports", () => {
  it("exports WebVTT, RTTM, and splits same-speaker overlap into tier #2 in Praat TextGrid", () => {
    const segs = [
      { id: "1", start: 0, end: 3, speaker: "S1", text: "Halo semua" },
      { id: "2", start: 2, end: 5, speaker: "S1", text: "Maaf menyela" }
    ];
    expect(buildWebVtt(segs).files[0]!.content).toContain("WEBVTT");
    expect(buildRttm("rec1", segs).files[0]!.content).toContain("SPEAKER rec1");

    const praat = buildPraatTextGrid(segs, 6).files[0]!.content;
    expect(praat).toContain('name = "S1"');
    expect(praat).toContain('name = "S1#2"');
  });

  it("interpolates MOTChallenge across all frames (1-indexed), skips off ranges, and exports OpenPCDet", () => {
    const mot = buildMotChallenge([
      {
        id: 1,
        keys: [
          { f: 0, x: 0, y: 0, w: 10, h: 20 },
          { f: 4, x: 40, y: 0, w: 10, h: 20 }
        ],
        off: [[2, 2]]
      }
    ]);
    const lines = mot.files[0]!.content.trim().split("\n");
    // frames 0,1,3,4 -> 1-indexed 1,2,4,5 (frame 2 skipped)
    expect(lines).toHaveLength(4);
    expect(lines[0]!.startsWith("1,1,0.00")).toBe(true);
    expect(lines[1]!.startsWith("2,1,10.00")).toBe(true);
    expect(lines[2]!.startsWith("4,1,30.00")).toBe(true);
    expect(lines[3]!.startsWith("5,1,40.00")).toBe(true);

    const pcd = buildOpenPCDet([{ label: "Car", x: 1, y: 2, z: 0.5, l: 4, w: 2, h: 1.5, yaw: 0.2 }]);
    expect(pcd.files[0]!.content).toContain("1.000 2.000 0.500 4.000 2.000 1.500 0.2000 Car");
  });
});
