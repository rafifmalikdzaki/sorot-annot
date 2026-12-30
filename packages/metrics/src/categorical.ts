import type { MetricValue } from "./types.js";

function countPairs(a: readonly string[], b: readonly string[]): {
  n: number;
  cats: string[];
  matrix: Map<string, number>;
  margA: Map<string, number>;
  margB: Map<string, number>;
  agree: number;
} {
  const catsSet = new Set<string>();
  const matrix = new Map<string, number>();
  const margA = new Map<string, number>();
  const margB = new Map<string, number>();
  let n = 0;
  let agree = 0;

  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const va = a[i];
    const vb = b[i];
    if (va === undefined || vb === undefined || va === "" || vb === "") continue;
    n += 1;
    catsSet.add(va);
    catsSet.add(vb);
    if (va === vb) agree += 1;
    const key = `${va}\u0000${vb}`;
    matrix.set(key, (matrix.get(key) ?? 0) + 1);
    margA.set(va, (margA.get(va) ?? 0) + 1);
    margB.set(vb, (margB.get(vb) ?? 0) + 1);
  }
  return { n, cats: [...catsSet].sort(), matrix, margA, margB, agree };
}

export function percentAgreement(a: readonly string[], b: readonly string[]): MetricValue {
  const { n, agree } = countPairs(a, b);
  if (n === 0) return { defined: false, reason: "no_paired_items", n: 0 };
  return { defined: true, value: agree / n, n };
}

export function cohenKappa(a: readonly string[], b: readonly string[]): MetricValue {
  const { n, cats, margA, margB, agree } = countPairs(a, b);
  if (n === 0) return { defined: false, reason: "no_paired_items", n: 0 };
  const po = agree / n;
  let pe = 0;
  for (const c of cats) {
    pe += ((margA.get(c) ?? 0) / n) * ((margB.get(c) ?? 0) / n);
  }
  if (Math.abs(1 - pe) < 1e-12) {
    return { defined: false, reason: "zero_expected_disagreement", n };
  }
  return { defined: true, value: (po - pe) / (1 - pe), n };
}

export function weightedKappa(
  a: readonly number[],
  b: readonly number[],
  weight: "linear" | "quadratic" = "quadratic"
): MetricValue {
  const pairs: Array<[number, number]> = [];
  const catSet = new Set<number>();
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const va = a[i];
    const vb = b[i];
    if (va === undefined || vb === undefined || !Number.isFinite(va) || !Number.isFinite(vb)) continue;
    pairs.push([va, vb]);
    catSet.add(va);
    catSet.add(vb);
  }
  const n = pairs.length;
  if (n === 0) return { defined: false, reason: "no_paired_items", n: 0 };
  const cats = [...catSet].sort((x, y) => x - y);
  const k = cats.length;
  if (k <= 1) return { defined: false, reason: "single_category", n };

  const minC = cats[0]!;
  const maxC = cats[cats.length - 1]!;
  const span = maxC - minC;
  const dist = (x: number, y: number): number => {
    const d = Math.abs(x - y) / span;
    return weight === "quadratic" ? d * d : d;
  };

  let obsDis = 0;
  const margA = new Map<number, number>();
  const margB = new Map<number, number>();
  for (const [va, vb] of pairs) {
    obsDis += dist(va, vb);
    margA.set(va, (margA.get(va) ?? 0) + 1);
    margB.set(vb, (margB.get(vb) ?? 0) + 1);
  }
  obsDis /= n;

  let expDis = 0;
  for (const ci of cats) {
    for (const cj of cats) {
      expDis += dist(ci, cj) * ((margA.get(ci) ?? 0) / n) * ((margB.get(cj) ?? 0) / n);
    }
  }
  if (expDis < 1e-12) return { defined: false, reason: "zero_expected_disagreement", n };
  return { defined: true, value: 1 - obsDis / expDis, n };
}

export function fleissKappa(
  matrix: readonly (readonly string[])[],
  categories?: readonly string[]
): MetricValue {
  const N = matrix.length;
  if (N === 0) return { defined: false, reason: "no_items", n: 0 };
  const kSet = new Set<string>(categories ?? []);
  const rowCounts: Array<Map<string, number>> = [];
  let raterCount = -1;

  for (const row of matrix) {
    if (raterCount === -1) raterCount = row.length;
    if (row.length !== raterCount) {
      return { defined: false, reason: "unequal_rater_counts", n: N };
    }
    const counts = new Map<string, number>();
    for (const v of row) {
      kSet.add(v);
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    rowCounts.push(counts);
  }

  if (raterCount < 2) return { defined: false, reason: "need_at_least_2_raters", n: N };
  const cats = [...kSet].sort();
  if (cats.length <= 1) return { defined: false, reason: "single_category", n: N };

  let pBar = 0;
  for (const counts of rowCounts) {
    let sumSq = 0;
    for (const c of cats) {
      const n_ij = counts.get(c) ?? 0;
      sumSq += n_ij * n_ij;
    }
    pBar += (sumSq - raterCount) / (raterCount * (raterCount - 1));
  }
  pBar /= N;

  let peBar = 0;
  for (const c of cats) {
    let total = 0;
    for (const counts of rowCounts) total += counts.get(c) ?? 0;
    const pj = total / (N * raterCount);
    peBar += pj * pj;
  }

  if (Math.abs(1 - peBar) < 1e-12) {
    return { defined: false, reason: "zero_expected_disagreement", n: N };
  }
  return { defined: true, value: (pBar - peBar) / (1 - peBar), n: N };
}

export function krippendorffAlpha(
  units: readonly (readonly (string | number | null | undefined)[])[],
  level: "nominal" | "ordinal" | "interval" = "nominal"
): MetricValue {
  // Filter to units with at least 2 valid ratings
  const validUnits: Array<Array<string | number>> = [];
  const allVals: Array<string | number> = [];

  for (const row of units) {
    const clean = row.filter((v): v is string | number => v !== null && v !== undefined && v !== "");
    if (clean.length >= 2) {
      validUnits.push(clean);
      allVals.push(...clean);
    }
  }

  const N = validUnits.length;
  const nTotal = allVals.length;
  if (N === 0 || nTotal < 2) {
    return { defined: false, reason: "insufficient_paired_ratings", n: N };
  }

  const uniqueVals = [...new Set(allVals)].sort((a, b) =>
    typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b))
  );
  if (uniqueVals.length <= 1) {
    return { defined: false, reason: "single_category", n: N };
  }

  const freqs = new Map<string | number, number>();
  for (const v of allVals) freqs.set(v, (freqs.get(v) ?? 0) + 1);

  const deltaSq = (c: string | number, k: string | number): number => {
    if (c === k) return 0;
    if (level === "nominal") return 1;
    if (level === "interval") {
      const d = Number(c) - Number(k);
      return d * d;
    }
    // Ordinal metric: sum of frequencies between ranks inclusive minus endpoints/2
    const i1 = uniqueVals.indexOf(c);
    const i2 = uniqueVals.indexOf(k);
    const lo = Math.min(i1, i2);
    const hi = Math.max(i1, i2);
    let s = 0;
    for (let g = lo; g <= hi; g += 1) {
      s += freqs.get(uniqueVals[g]!) ?? 0;
    }
    const adj = s - ((freqs.get(uniqueVals[lo]!) ?? 0) + (freqs.get(uniqueVals[hi]!) ?? 0)) / 2;
    return adj * adj;
  };

  let Do = 0;
  for (const u of validUnits) {
    const m = u.length;
    let unitSum = 0;
    for (let i = 0; i < m; i += 1) {
      for (let j = i + 1; j < m; j += 1) {
        unitSum += 2 * deltaSq(u[i]!, u[j]!);
      }
    }
    Do += unitSum / (m - 1);
  }
  Do /= nTotal;

  let De = 0;
  for (let i = 0; i < uniqueVals.length; i += 1) {
    const ci = uniqueVals[i]!;
    const ni = freqs.get(ci) ?? 0;
    for (let j = i + 1; j < uniqueVals.length; j += 1) {
      const cj = uniqueVals[j]!;
      const nj = freqs.get(cj) ?? 0;
      De += 2 * ni * nj * deltaSq(ci, cj);
    }
  }
  De /= nTotal * (nTotal - 1);

  if (De < 1e-12) return { defined: false, reason: "zero_expected_disagreement", n: N };
  return { defined: true, value: 1 - Do / De, n: N };
}

export function gwetAC1(a: readonly string[], b: readonly string[]): MetricValue {
  const { n, cats, margA, margB, agree } = countPairs(a, b);
  if (n === 0) return { defined: false, reason: "no_paired_items", n: 0 };
  const q = cats.length;
  if (q <= 1) return { defined: false, reason: "single_category", n };
  const po = agree / n;
  let sumPi = 0;
  for (const c of cats) {
    const pi = ((margA.get(c) ?? 0) + (margB.get(c) ?? 0)) / (2 * n);
    sumPi += pi * (1 - pi);
  }
  const pe = sumPi / (q - 1);
  if (Math.abs(1 - pe) < 1e-12) return { defined: false, reason: "zero_denominator", n };
  return { defined: true, value: (po - pe) / (1 - pe), n };
}

export function pabak(a: readonly string[], b: readonly string[], numCategories?: number): MetricValue {
  const { n, cats, agree } = countPairs(a, b);
  if (n === 0) return { defined: false, reason: "no_paired_items", n: 0 };
  const po = agree / n;
  const k = numCategories ?? Math.max(cats.length, 2);
  if (k <= 1) return { defined: false, reason: "single_category", n };
  return { defined: true, value: (k * po - 1) / (k - 1), n };
}

export function hierarchicalKappa(
  pathsA: readonly (readonly string[])[],
  pathsB: readonly (readonly string[])[]
): Record<number, MetricValue> {
  const maxDepth = Math.max(
    ...pathsA.map((p) => p.length),
    ...pathsB.map((p) => p.length),
    0
  );
  const out: Record<number, MetricValue> = {};
  for (let depth = 1; depth <= maxDepth; depth += 1) {
    const aLevel: string[] = [];
    const bLevel: string[] = [];
    for (let i = 0; i < Math.min(pathsA.length, pathsB.length); i += 1) {
      const pa = pathsA[i]!;
      const pb = pathsB[i]!;
      if (pa.length >= depth && pb.length >= depth) {
        aLevel.push(pa.slice(0, depth).join("/"));
        bLevel.push(pb.slice(0, depth).join("/"));
      }
    }
    out[depth] = cohenKappa(aLevel, bLevel);
  }
  return out;
}
