import { describe, expect, it } from "vitest";
import {
  checkWebCodecsSupport,
  computeMedicalMetrics,
  countPointsInsideCuboid,
  downsamplePointCloud,
  findNearestPeak,
  isScannedPdfPage,
  stripDicomPhiHeaders
} from "../src/features/media/helpers";

describe("Stage 8 media workspace helpers", () => {
  it("handles scanned PDF redirect, peak snapping, and WebCodecs guard", () => {
    expect(isScannedPdfPage(0)).toBe(true);
    expect(isScannedPdfPage(120)).toBe(false);
    expect(findNearestPeak([0, 1, 9, 2, 0], 1, 2)).toBe(2);
    expect(checkWebCodecsSupport({}).supported).toBe(false);
    expect(checkWebCodecsSupport({ VideoDecoder: () => {} }).supported).toBe(true);
  });

  it("strips DICOM PHI headers, guards missing voxel spacing, downsamples 3D clouds, and counts cuboid points", () => {
    const phi = stripDicomPhiHeaders({ PatientName: "Budi", PatientID: "123", Rows: 512 });
    expect(phi.sanitized).toEqual({ Rows: 512 });
    expect(phi.strippedKeys).toEqual(["PatientName", "PatientID"]);

    expect(computeMedicalMetrics(1000).displayUnits).toBe(false);
    expect(computeMedicalMetrics(1000, { x: 0.5, y: 0.5, z: 2 }).volumeMm3).toBeCloseTo(500, 6);

    expect(downsamplePointCloud([1, 2, 3, 4, 5, 6], 3)).toHaveLength(3);
    expect(
      countPointsInsideCuboid(
        [
          [0, 0, 0],
          [1.2, 0, 0],
          [10, 10, 10]
        ],
        { x: 0, y: 0, z: 0, l: 2, w: 2, h: 2 }
      )
    ).toEqual({ inside: 1, nearOutside: 1 });
  });
});
