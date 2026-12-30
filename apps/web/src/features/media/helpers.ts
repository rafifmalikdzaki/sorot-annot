/**
 * Pure domain helpers for Stage 8 media workspaces:
 * - 8a PDF: scanned-page detection redirecting to OCR
 * - 8b Audio/Signal: empty-segment warnings & peak snapping
 * - 8c Video: WebCodecs support guard
 * - 8d Medical & 3D: PHI header stripping, mm/mm³ spacing guard, >1M point downsampling
 */

export function isScannedPdfPage(textLayerLength: number): boolean {
  return textLayerLength === 0;
}

export function findNearestPeak(samples: readonly number[], targetIndex: number, radius = 5): number {
  const lo = Math.max(0, targetIndex - radius);
  const hi = Math.min(samples.length - 1, targetIndex + radius);
  let bestIdx = targetIndex;
  let bestVal = -Infinity;
  for (let i = lo; i <= hi; i += 1) {
    const v = samples[i] ?? -Infinity;
    if (v > bestVal) {
      bestVal = v;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function checkWebCodecsSupport(globalObj: { VideoDecoder?: unknown }): {
  supported: boolean;
  advice?: string;
} {
  if (typeof globalObj.VideoDecoder === "function") {
    return { supported: true };
  }
  return {
    supported: false,
    advice: "WebCodecs is unavailable in this browser. Extract frames before annotating frame-accurately."
  };
}

const PHI_HEADER_KEYS = new Set([
  "PatientName",
  "PatientID",
  "PatientBirthDate",
  "PatientSex",
  "PatientAddress",
  "InstitutionName"
]);

export function stripDicomPhiHeaders(headers: Record<string, unknown>): {
  sanitized: Record<string, unknown>;
  strippedKeys: string[];
} {
  const sanitized: Record<string, unknown> = {};
  const strippedKeys: string[] = [];
  for (const [k, v] of Object.entries(headers)) {
    if (PHI_HEADER_KEYS.has(k)) {
      strippedKeys.push(k);
    } else {
      sanitized[k] = v;
    }
  }
  return { sanitized, strippedKeys };
}

export function computeMedicalMetrics(
  voxelCount: number,
  spacing?: { x: number; y: number; z: number }
): { volumeMm3: number | null; displayUnits: boolean; disclaimer: string } {
  const disclaimer = "Research tool only — not for clinical diagnosis.";
  if (!spacing || spacing.x <= 0 || spacing.y <= 0 || spacing.z <= 0) {
    return { volumeMm3: null, displayUnits: false, disclaimer };
  }
  return {
    volumeMm3: voxelCount * spacing.x * spacing.y * spacing.z,
    displayUnits: true,
    disclaimer
  };
}

export function downsamplePointCloud<T>(points: readonly T[], maxPoints = 1_000_000): T[] {
  if (points.length <= maxPoints) return [...points];
  const step = Math.ceil(points.length / maxPoints);
  const out: T[] = [];
  for (let i = 0; i < points.length; i += step) {
    out.push(points[i]!);
  }
  return out;
}

export function countPointsInsideCuboid(
  points: readonly [number, number, number][],
  cuboid: { x: number; y: number; z: number; l: number; w: number; h: number }
): { inside: number; nearOutside: number } {
  let inside = 0;
  let nearOutside = 0;
  for (const [px, py, pz] of points) {
    const dx = Math.abs(px - cuboid.x);
    const dy = Math.abs(py - cuboid.y);
    const dz = Math.abs(pz - cuboid.z);
    const inBox = dx <= cuboid.l / 2 && dy <= cuboid.w / 2 && dz <= cuboid.h / 2;
    if (inBox) inside += 1;
    else if (dx <= cuboid.l / 2 + 0.5 && dy <= cuboid.w / 2 + 0.5 && dz <= cuboid.h / 2 + 0.5) {
      nearOutside += 1;
    }
  }
  return { inside, nearOutside };
}
