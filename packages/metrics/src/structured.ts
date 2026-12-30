import type { MetricValue } from "./types.js";

export interface SimpleSpan {
  label: string;
  start: number;
  end: number;
}

export function spanF1(
  gold: readonly SimpleSpan[],
  pred: readonly SimpleSpan[],
  mode: "exact" | "overlap" = "exact"
): MetricValue {
  if (gold.length === 0 && pred.length === 0) {
    return { defined: true, value: 1, n: 0 };
  }
  if (mode === "exact") {
    const gSet = new Set(gold.map((s) => `${s.label}\u0000${s.start}\u0000${s.end}`));
    let tp = 0;
    const pSet = new Set(pred.map((s) => `${s.label}\u0000${s.start}\u0000${s.end}`));
    for (const k of pSet) if (gSet.has(k)) tp += 1;
    const denom = gSet.size + pSet.size;
    return { defined: true, value: denom === 0 ? 1 : (2 * tp) / denom, n: gold.length };
  }

  // Character/code-point overlap F1
  const expand = (spans: readonly SimpleSpan[]) => {
    const s = new Set<string>();
    for (const sp of spans) {
      for (let i = sp.start; i < sp.end; i += 1) s.add(`${sp.label}\u0000${i}`);
    }
    return s;
  };
  const gCells = expand(gold);
  const pCells = expand(pred);
  let tp = 0;
  for (const x of pCells) if (gCells.has(x)) tp += 1;
  const denom = gCells.size + pCells.size;
  return { defined: true, value: denom === 0 ? 1 : (2 * tp) / denom, n: gold.length };
}

export interface SimpleBox {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export function boxIoU(a: SimpleBox, b: SimpleBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  const inter = w > 0 && h > 0 ? w * h : 0;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

export function boxMatchingF1(
  gold: readonly SimpleBox[],
  pred: readonly SimpleBox[],
  threshold = 0.5
): MetricValue {
  if (gold.length === 0 && pred.length === 0) return { defined: true, value: 1, n: 0 };
  const pairs: Array<{ i: number; j: number; v: number }> = [];
  for (let i = 0; i < gold.length; i += 1) {
    for (let j = 0; j < pred.length; j += 1) {
      if (gold[i]!.label === pred[j]!.label) {
        const v = boxIoU(gold[i]!, pred[j]!);
        if (v >= threshold) pairs.push({ i, j, v });
      }
    }
  }
  pairs.sort((a, b) => b.v - a.v);
  const usedG = new Set<number>();
  const usedP = new Set<number>();
  let tp = 0;
  for (const p of pairs) {
    if (!usedG.has(p.i) && !usedP.has(p.j)) {
      usedG.add(p.i);
      usedP.add(p.j);
      tp += 1;
    }
  }
  return { defined: true, value: (2 * tp) / (gold.length + pred.length), n: gold.length };
}

export function maskDiceIoU(
  goldMask: readonly number[],
  predMask: readonly number[]
): { dice: MetricValue; iou: MetricValue } {
  const len = Math.min(goldMask.length, predMask.length);
  let inter = 0;
  let gSum = 0;
  let pSum = 0;
  for (let i = 0; i < len; i += 1) {
    const g = (goldMask[i] ?? 0) > 0 ? 1 : 0;
    const p = (predMask[i] ?? 0) > 0 ? 1 : 0;
    inter += g & p;
    gSum += g;
    pSum += p;
  }
  const union = gSum + pSum - inter;
  if (gSum + pSum === 0) {
    return {
      dice: { defined: true, value: 1, n: len },
      iou: { defined: true, value: 1, n: len }
    };
  }
  return {
    dice: { defined: true, value: (2 * inter) / (gSum + pSum), n: len },
    iou: { defined: true, value: union > 0 ? inter / union : 0, n: len }
  };
}

export function levenshtein<T>(a: readonly T[], b: readonly T[]): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const temp = dp[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n]!;
}

export function normalizeText(text: string): string {
  return text.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
}

export function cer(reference: string, hypothesis: string): MetricValue {
  const ref = Array.from(reference);
  const hyp = Array.from(hypothesis);
  if (ref.length === 0) return { defined: false, reason: "empty_reference", n: 0 };
  return { defined: true, value: levenshtein(ref, hyp) / ref.length, n: ref.length };
}

export function wer(reference: string, hypothesis: string): MetricValue {
  const ref = normalizeText(reference).split(" ").filter(Boolean);
  const hyp = normalizeText(hypothesis).split(" ").filter(Boolean);
  if (ref.length === 0) return { defined: false, reason: "empty_reference", n: 0 };
  return { defined: true, value: levenshtein(ref, hyp) / ref.length, n: ref.length };
}

export function symmetricEditDistance(a: string, b: string): MetricValue {
  const ca = Array.from(a);
  const cb = Array.from(b);
  const maxLen = Math.max(ca.length, cb.length);
  if (maxLen === 0) return { defined: true, value: 0, n: 0 };
  return { defined: true, value: levenshtein(ca, cb) / maxLen, n: maxLen };
}

export function qaScore(reference: string, prediction: string): { em: number; f1: number } {
  const rNorm = normalizeText(reference);
  const pNorm = normalizeText(prediction);
  const em = rNorm === pNorm ? 1 : 0;
  const rToks = rNorm.split(" ").filter(Boolean);
  const pToks = pNorm.split(" ").filter(Boolean);
  if (rToks.length === 0 && pToks.length === 0) return { em: 1, f1: 1 };
  if (rToks.length === 0 || pToks.length === 0) return { em: 0, f1: 0 };
  const rCount = new Map<string, number>();
  for (const w of rToks) rCount.set(w, (rCount.get(w) ?? 0) + 1);
  let overlap = 0;
  for (const w of pToks) {
    const c = rCount.get(w) ?? 0;
    if (c > 0) {
      overlap += 1;
      rCount.set(w, c - 1);
    }
  }
  const f1 = overlap === 0 ? 0 : (2 * overlap) / (rToks.length + pToks.length);
  return { em, f1 };
}

export function rougeL(reference: string, candidate: string): MetricValue {
  const a = normalizeText(reference).split(" ").filter(Boolean);
  const b = normalizeText(candidate).split(" ").filter(Boolean);
  if (a.length === 0 || b.length === 0) return { defined: false, reason: "empty_text", n: 0 };
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    Array.from({ length: b.length + 1 }, () => 0)
  );
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i]![j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1]![j - 1]! + 1
          : Math.max(dp[i - 1]![j]!, dp[i]![j - 1]!);
    }
  }
  const lcs = dp[a.length]![b.length]!;
  return { defined: true, value: (2 * lcs) / (a.length + b.length), n: a.length };
}

export function chrf(reference: string, candidate: string, maxOrder = 6, beta = 2): MetricValue {
  const r = reference.replace(/\s+/g, "");
  const c = candidate.replace(/\s+/g, "");
  if (r.length === 0 || c.length === 0) return { defined: false, reason: "empty_text", n: 0 };
  const ngrams = (s: string, n: number) => {
    const m = new Map<string, number>();
    for (let i = 0; i <= s.length - n; i += 1) {
      const g = s.slice(i, i + n);
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  let pSum = 0;
  let rSum = 0;
  let orders = 0;
  for (let n = 1; n <= maxOrder; n += 1) {
    const rm = ngrams(r, n);
    const cm = ngrams(c, n);
    if (rm.size === 0 || cm.size === 0) continue;
    let match = 0;
    for (const [g, count] of cm) {
      match += Math.min(count, rm.get(g) ?? 0);
    }
    const totalR = [...rm.values()].reduce((a, b) => a + b, 0);
    const totalC = [...cm.values()].reduce((a, b) => a + b, 0);
    pSum += match / totalC;
    rSum += match / totalR;
    orders += 1;
  }
  if (orders === 0) return { defined: false, reason: "text_too_short", n: 0 };
  const p = pSum / orders;
  const rec = rSum / orders;
  const betaSq = beta * beta;
  const denom = betaSq * p + rec;
  if (denom === 0) return { defined: true, value: 0, n: orders };
  return { defined: true, value: ((1 + betaSq) * p * rec) / denom, n: orders };
}

export function relationF1(
  gold: readonly string[],
  pred: readonly string[]
): MetricValue {
  if (gold.length === 0 && pred.length === 0) return { defined: true, value: 1, n: 0 };
  const gSet = new Set(gold);
  const pSet = new Set(pred);
  let tp = 0;
  for (const r of pSet) if (gSet.has(r)) tp += 1;
  return { defined: true, value: (2 * tp) / (gSet.size + pSet.size), n: gSet.size };
}

export function eventF1(
  goldTimes: readonly number[],
  predTimes: readonly number[],
  toleranceSec = 0.25
): MetricValue {
  if (goldTimes.length === 0 && predTimes.length === 0) return { defined: true, value: 1, n: 0 };
  const used = new Set<number>();
  let tp = 0;
  for (const g of goldTimes) {
    let bestIdx = -1;
    let bestDist = Infinity;
    for (let j = 0; j < predTimes.length; j += 1) {
      if (used.has(j)) continue;
      const d = Math.abs(g - predTimes[j]!);
      if (d <= toleranceSec && d < bestDist) {
        bestDist = d;
        bestIdx = j;
      }
    }
    if (bestIdx >= 0) {
      used.add(bestIdx);
      tp += 1;
    }
  }
  return { defined: true, value: (2 * tp) / (goldTimes.length + predTimes.length), n: goldTimes.length };
}

export function cuboidIoU3D(
  a: { x: number; y: number; z: number; l: number; w: number; h: number },
  b: { x: number; y: number; z: number; l: number; w: number; h: number }
): number {
  const overlap = (ca: number, sa: number, cb: number, sb: number) =>
    Math.max(0, Math.min(ca + sa / 2, cb + sb / 2) - Math.max(ca - sa / 2, cb - sb / 2));
  const ox = overlap(a.x, a.l, b.x, b.l);
  const oy = overlap(a.y, a.w, b.y, b.w);
  const oz = overlap(a.z, a.h, b.z, b.h);
  const inter = ox * oy * oz;
  const volA = a.l * a.w * a.h;
  const volB = b.l * b.w * b.h;
  const union = volA + volB - inter;
  return union > 0 ? inter / union : 0;
}

export function oks(
  goldPts: readonly [number, number, number][],
  predPts: readonly [number, number, number][],
  area: number,
  sigmas?: readonly number[]
): MetricValue {
  if (area <= 0) return { defined: false, reason: "zero_area", n: 0 };
  let num = 0;
  let count = 0;
  for (let i = 0; i < Math.min(goldPts.length, predPts.length); i += 1) {
    const [gx, gy, gv] = goldPts[i]!;
    if (gv === 0) continue;
    const [px, py] = predPts[i]!;
    const dSq = (gx - px) ** 2 + (gy - py) ** 2;
    const s = sigmas?.[i] ?? 0.05;
    num += Math.exp(-dSq / (2 * area * (2 * s) ** 2));
    count += 1;
  }
  if (count === 0) return { defined: false, reason: "no_visible_keypoints", n: 0 };
  return { defined: true, value: num / count, n: count };
}
