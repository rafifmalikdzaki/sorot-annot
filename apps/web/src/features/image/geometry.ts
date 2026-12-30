export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function clampZoom(zoom: number): number {
  return Math.min(8, Math.max(1, Math.round(zoom * 100) / 100));
}

/**
 * Computes next pan offset when zooming around a cursor position so the pixel
 * under the cursor stays fixed.
 */
export function zoomAroundCursor(
  prevZoom: number,
  nextZoomRaw: number,
  prevPan: Point,
  cursorScreen: Point
): { zoom: number; pan: Point } {
  const zoom = clampZoom(nextZoomRaw);
  const worldX = (cursorScreen.x - prevPan.x) / prevZoom;
  const worldY = (cursorScreen.y - prevPan.y) / prevZoom;
  return {
    zoom,
    pan: {
      x: cursorScreen.x - worldX * zoom,
      y: cursorScreen.y - worldY * zoom
    }
  };
}

/** Rounds coordinates to original image pixels, clamps to image bounds, enforces min 2px shape. */
export function clampBoxToImage(box: Rect, imgW: number, imgH: number): Rect {
  const x = Math.max(0, Math.min(imgW - 2, Math.round(box.x)));
  const y = Math.max(0, Math.min(imgH - 2, Math.round(box.y)));
  const w = Math.max(2, Math.min(imgW - x, Math.round(box.w)));
  const h = Math.max(2, Math.min(imgH - y, Math.round(box.h)));
  return { x, y, w, h };
}

/** Computes corner loupe placement so it never covers the dragged corner or clips off-screen. */
export function placeLoupe(
  handleScreen: Point,
  viewportW: number,
  viewportH: number,
  loupeSize = 128,
  offset = 24,
  isTouch = false
): Point {
  if (isTouch) {
    return {
      x: Math.max(8, Math.min(viewportW - loupeSize - 8, handleScreen.x - loupeSize / 2)),
      y: Math.max(8, handleScreen.y - loupeSize - offset * 2)
    };
  }
  const preferRight = handleScreen.x + offset + loupeSize <= viewportW - 8;
  const preferBottom = handleScreen.y + offset + loupeSize <= viewportH - 8;
  return {
    x: preferRight ? handleScreen.x + offset : Math.max(8, handleScreen.x - offset - loupeSize),
    y: preferBottom ? handleScreen.y + offset : Math.max(8, handleScreen.y - offset - loupeSize)
  };
}

/** Computes the 4 rotated corners of an OBB (clockwise angle in degrees). */
export function obbCorners(obb: {
  cx: number;
  cy: number;
  w: number;
  h: number;
  angle: number;
}): [Point, Point, Point, Point] {
  const rad = (obb.angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const hw = obb.w / 2;
  const hh = obb.h / 2;
  const local: [number, number][] = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh]
  ];
  return local.map(([lx, ly]) => ({
    x: obb.cx + lx * cos - ly * sin,
    y: obb.cy + lx * sin + ly * cos
  })) as [Point, Point, Point, Point];
}

/** Encodes a binary mask (row-major length = width*height) into COCO column-major RLE starting at background 0. */
export function encodeCocoRle(maskRowMajor: Uint8Array, width: number, height: number): number[] {
  const counts: number[] = [];
  let cur = 0;
  let run = 0;
  for (let x = 0; x < width; x += 1) {
    for (let y = 0; y < height; y += 1) {
      const bit = maskRowMajor[y * width + x]! > 0 ? 1 : 0;
      if (bit === cur) {
        run += 1;
      } else {
        counts.push(run);
        cur = bit;
        run = 1;
      }
    }
  }
  counts.push(run);
  return counts;
}

export function decodeCocoRle(counts: readonly number[], width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  let cur = 0;
  let pos = 0;
  for (const run of counts) {
    for (let r = 0; r < run; r += 1) {
      const x = Math.floor(pos / height);
      const y = pos % height;
      if (x < width && y < height) {
        out[y * width + x] = cur;
      }
      pos += 1;
    }
    cur = 1 - cur;
  }
  return out;
}

/** Counts connected foreground components and optionally removes specks smaller than minArea. */
export function despeckleMask(
  mask: Uint8Array,
  width: number,
  height: number,
  minArea = 4
): { cleaned: Uint8Array; area: number; components: number; removedSpecks: number } {
  const visited = new Uint8Array(mask.length);
  const cleaned = new Uint8Array(mask);
  let components = 0;
  let removedSpecks = 0;
  let area = 0;

  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i] || visited[i]) continue;
    const queue = [i];
    visited[i] = 1;
    const pixels: number[] = [];
    while (queue.length > 0) {
      const idx = queue.pop()!;
      pixels.push(idx);
      const x = idx % width;
      const y = Math.floor(idx / width);
      const neighbors = [
        x > 0 ? idx - 1 : -1,
        x + 1 < width ? idx + 1 : -1,
        y > 0 ? idx - width : -1,
        y + 1 < height ? idx + width : -1
      ];
      for (const n of neighbors) {
        if (n >= 0 && mask[n] && !visited[n]) {
          visited[n] = 1;
          queue.push(n);
        }
      }
    }
    if (pixels.length < minArea) {
      for (const p of pixels) cleaned[p] = 0;
      removedSpecks += 1;
    } else {
      components += 1;
      area += pixels.length;
    }
  }
  return { cleaned, area, components, removedSpecks };
}
