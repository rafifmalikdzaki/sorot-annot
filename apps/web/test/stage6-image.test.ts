import { describe, expect, it } from "vitest";
import {
  clampBoxToImage,
  clampZoom,
  decodeCocoRle,
  despeckleMask,
  encodeCocoRle,
  obbCorners,
  placeLoupe,
  zoomAroundCursor
} from "../src/features/image/geometry";
import { createColorSegmenter } from "../src/features/image/segmenter";

describe("Stage 6a Image geometry & segmenter", () => {
  it("clamps zoom 100%-800% and preserves cursor world coordinate", () => {
    expect(clampZoom(0.2)).toBe(1);
    expect(clampZoom(12)).toBe(8);
    const { zoom, pan } = zoomAroundCursor(1, 2, { x: 0, y: 0 }, { x: 100, y: 50 });
    expect(zoom).toBe(2);
    expect((100 - pan.x) / zoom).toBeCloseTo(100, 6);
    expect((50 - pan.y) / zoom).toBeCloseTo(50, 6);
  });

  it("enforces min 2px shape, original-pixel clamping, edge-avoiding loupe, and OBB corners", () => {
    expect(clampBoxToImage({ x: -5, y: 10.4, w: 0.5, h: 100 }, 50, 50)).toEqual({
      x: 0,
      y: 10,
      w: 2,
      h: 40
    });
    const cornerLoupe = placeLoupe({ x: 390, y: 390 }, 400, 400, 100, 20, false);
    expect(cornerLoupe.x).toBeLessThan(390);
    expect(cornerLoupe.y).toBeLessThan(390);
    expect(obbCorners({ cx: 10, cy: 10, w: 20, h: 10, angle: 90 })[0]!.x).toBeCloseTo(15, 4);
  });

  it("round-trips COCO column-major RLE with exact width*height sum and despeckles tiny blobs", () => {
    const w = 6;
    const h = 4;
    const mask = new Uint8Array(w * h);
    // 2x2 block + 1 stray pixel
    mask[0] = 1;
    mask[1] = 1;
    mask[w] = 1;
    mask[w + 1] = 1;
    mask[h * w - 1] = 1;

    const rle = encodeCocoRle(mask, w, h);
    expect(rle.reduce((a, b) => a + b, 0)).toBe(w * h);
    expect(decodeCocoRle(rle, w, h)).toEqual(mask);

    const ds = despeckleMask(mask, w, h, 3);
    expect(ds.components).toBe(1);
    expect(ds.removedSpecks).toBe(1);
    expect(ds.area).toBe(4);
  });

  it("segments connected regions by color similarity with positive/negative clicks", async () => {
    const width = 4;
    const height = 4;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      const isLeft = i % width < 2;
      data[i * 4] = isLeft ? 250 : 10;
      data[i * 4 + 1] = isLeft ? 250 : 10;
      data[i * 4 + 2] = isLeft ? 250 : 10;
      data[i * 4 + 3] = 255;
    }
    const seg = createColorSegmenter();
    await seg.prepare({ width, height, data });
    const res = await seg.segment([{ x: 0, y: 0, positive: true }], 10);
    expect(res.origin).toBe("color");
    expect(res.coverageRatio).toBeCloseTo(0.5, 4);
  });
});
