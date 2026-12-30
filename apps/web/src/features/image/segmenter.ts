import type { Point } from "./geometry";

export interface SegmentPoint extends Point {
  positive: boolean;
}

export interface RgbaImageBuffer {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface SegmentResult {
  mask: Uint8Array;
  origin: "color" | "sam";
  coverageRatio: number;
}

export interface Segmenter {
  prepare(image: RgbaImageBuffer): Promise<void>;
  segment(points: readonly SegmentPoint[], tolerance?: number): Promise<SegmentResult>;
}

function rgbDist(data: Uint8ClampedArray, i: number, j: number): number {
  const dr = (data[i] ?? 0) - (data[j] ?? 0);
  const dg = (data[i + 1] ?? 0) - (data[j + 1] ?? 0);
  const db = (data[i + 2] ?? 0) - (data[j + 2] ?? 0);
  return Math.hypot(dr, dg, db);
}

/**
 * Zero-GPU offline color-similarity flood-fill segmenter.
 * Positive clicks add connected similar-color regions; negative clicks subtract them.
 */
export function createColorSegmenter(): Segmenter {
  let img: RgbaImageBuffer | null = null;

  return {
    async prepare(image) {
      img = image;
    },
    async segment(points, tolerance = 32) {
      if (!img) throw new Error("Segmenter not prepared");
      const { width, height, data } = img;
      const mask = new Uint8Array(width * height);

      const flood = (seedX: number, seedY: number, fillValue: 0 | 1) => {
        const sx = Math.max(0, Math.min(width - 1, Math.round(seedX)));
        const sy = Math.max(0, Math.min(height - 1, Math.round(seedY)));
        const seedIdx = (sy * width + sx) * 4;
        const seen = new Uint8Array(width * height);
        const stack = [sy * width + sx];
        seen[sy * width + sx] = 1;

        while (stack.length > 0) {
          const p = stack.pop()!;
          const px = p % width;
          const py = Math.floor(p / width);
          if (rgbDist(data, p * 4, seedIdx) <= tolerance) {
            mask[p] = fillValue;
            if (px > 0 && !seen[p - 1]) { seen[p - 1] = 1; stack.push(p - 1); }
            if (px + 1 < width && !seen[p + 1]) { seen[p + 1] = 1; stack.push(p + 1); }
            if (py > 0 && !seen[p - width]) { seen[p - width] = 1; stack.push(p - width); }
            if (py + 1 < height && !seen[p + width]) { seen[p + width] = 1; stack.push(p + width); }
          }
        }
      };

      for (const pt of points) {
        flood(pt.x, pt.y, pt.positive ? 1 : 0);
      }

      let fg = 0;
      for (let i = 0; i < mask.length; i += 1) fg += mask[i]!;
      return {
        mask,
        origin: "color",
        coverageRatio: mask.length ? fg / mask.length : 0
      };
    }
  };
}

/** Optional external GPU SAM HTTP adapter (enabled only by admin config). */
export function createSamHttpSegmenter(endpoint: string): Segmenter {
  let imageMeta: { width: number; height: number } | null = null;
  return {
    async prepare(image) {
      imageMeta = { width: image.width, height: image.height };
    },
    async segment(points) {
      if (!imageMeta) throw new Error("SAM segmenter not prepared");
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ points })
      });
      if (!res.ok) throw new Error(`SAM service returned ${res.status}`);
      const body = (await res.json()) as { mask: number[] };
      const mask = new Uint8Array(body.mask);
      let fg = 0;
      for (let i = 0; i < mask.length; i += 1) fg += mask[i] ? 1 : 0;
      return { mask, origin: "sam", coverageRatio: mask.length ? fg / mask.length : 0 };
    }
  };
}
