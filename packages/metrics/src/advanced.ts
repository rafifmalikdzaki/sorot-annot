import type { MetricValue } from "./types.js";

function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function entropy(probs: readonly number[]): number {
  let h = 0;
  for (const p of probs) {
    if (p > 0) h -= p * Math.log2(p);
  }
  return h;
}

export function bootstrapCI(
  n: number,
  compute: (indices: number[]) => MetricValue,
  options: { iterations?: number; seed?: number; alpha?: number } = {}
): [number, number] | null {
  if (n < 2) return null;
  const iterations = options.iterations ?? 400;
  const alpha = options.alpha ?? 0.05;
  const rand = seededRng(options.seed ?? 42);
  const samples: number[] = [];

  for (let b = 0; b < iterations; b += 1) {
    const idxs: number[] = [];
    for (let i = 0; i < n; i += 1) {
      idxs.push(Math.floor(rand() * n));
    }
    const res = compute(idxs);
    if (res.defined) samples.push(res.value);
  }
  if (samples.length < 10) return null;
  samples.sort((a, b) => a - b);
  const loIdx = Math.floor((alpha / 2) * samples.length);
  const hiIdx = Math.min(samples.length - 1, Math.floor((1 - alpha / 2) * samples.length));
  return [samples[loIdx]!, samples[hiIdx]!];
}

export function mcnemar(
  aCorrect: readonly boolean[],
  bCorrect: readonly boolean[]
): { defined: boolean; reason?: string; b: number; c: number; chi2: number } {
  let b = 0; // A right, B wrong
  let c = 0; // A wrong, B right
  for (let i = 0; i < Math.min(aCorrect.length, bCorrect.length); i += 1) {
    if (aCorrect[i] && !bCorrect[i]) b += 1;
    else if (!aCorrect[i] && bCorrect[i]) c += 1;
  }
  if (b + c === 0) {
    return { defined: false, reason: "no_discordant_pairs", b, c, chi2: 0 };
  }
  // Continuity-corrected McNemar statistic
  const chi2 = ((Math.abs(b - c) - 1) ** 2) / (b + c);
  return { defined: true, b, c, chi2 };
}

export function permutationTest(
  a: readonly number[],
  b: readonly number[],
  options: { iterations?: number; seed?: number } = {}
): { defined: boolean; obsDiff: number; pValue: number } {
  const n = Math.min(a.length, b.length);
  if (n === 0) return { defined: false, obsDiff: 0, pValue: 1 };
  const mean = (arr: readonly number[]) => arr.reduce((x, y) => x + y, 0) / arr.length;
  const obsDiff = mean(a.slice(0, n)) - mean(b.slice(0, n));
  const iterations = options.iterations ?? 500;
  const rand = seededRng(options.seed ?? 42);
  let extreme = 0;
  for (let it = 0; it < iterations; it += 1) {
    let diffSum = 0;
    for (let i = 0; i < n; i += 1) {
      const sign = rand() < 0.5 ? 1 : -1;
      diffSum += sign * (a[i]! - b[i]!);
    }
    if (Math.abs(diffSum / n) >= Math.abs(obsDiff) - 1e-12) {
      extreme += 1;
    }
  }
  return { defined: true, obsDiff, pValue: (extreme + 1) / (iterations + 1) };
}

/**
 * Lightweight Dawid-Skene EM estimator returning posterior class probabilities per item.
 */
export function dawidSkene(
  observations: readonly (readonly (string | null)[])[],
  labels: readonly string[],
  iterations = 15
): { priors: Record<string, number>; posteriors: Array<Record<string, number>> } {
  const nItems = observations.length;
  const nRaters = observations[0]?.length ?? 0;
  const k = labels.length;
  const lIdx = new Map(labels.map((l, i) => [l, i]));

  // Initialize posteriors by majority vote
  const q: number[][] = Array.from({ length: nItems }, (_, i) => {
    const counts = Array.from({ length: k }, () => 0);
    let total = 0;
    for (let j = 0; j < nRaters; j += 1) {
      const v = observations[i]?.[j];
      if (v && lIdx.has(v)) {
        counts[lIdx.get(v)!]! += 1;
        total += 1;
      }
    }
    return counts.map((c) => (total > 0 ? c / total : 1 / k));
  });

  let priors = Array.from({ length: k }, () => 1 / k);

  for (let it = 0; it < iterations; it += 1) {
    // M-step: priors and confusion matrices
    priors = Array.from({ length: k }, () => 0);
    for (let i = 0; i < nItems; i += 1) {
      for (let c = 0; c < k; c += 1) priors[c]! += q[i]![c]!;
    }
    priors = priors.map((p) => (p + 1e-6) / (nItems + k * 1e-6));

    const confusion: number[][][] = Array.from({ length: nRaters }, () =>
      Array.from({ length: k }, () => Array.from({ length: k }, () => 1e-3))
    );
    for (let i = 0; i < nItems; i += 1) {
      for (let j = 0; j < nRaters; j += 1) {
        const v = observations[i]?.[j];
        if (!v || !lIdx.has(v)) continue;
        const obsC = lIdx.get(v)!;
        for (let trueC = 0; trueC < k; trueC += 1) {
          confusion[j]![trueC]![obsC]! += q[i]![trueC]!;
        }
      }
    }
    for (let j = 0; j < nRaters; j += 1) {
      for (let trueC = 0; trueC < k; trueC += 1) {
        const rowSum = confusion[j]![trueC]!.reduce((a, b) => a + b, 0);
        confusion[j]![trueC] = confusion[j]![trueC]!.map((v) => v / rowSum);
      }
    }

    // E-step
    for (let i = 0; i < nItems; i += 1) {
      const probs = Array.from({ length: k }, () => 0);
      for (let trueC = 0; trueC < k; trueC += 1) {
        let logP = Math.log(priors[trueC]!);
        for (let j = 0; j < nRaters; j += 1) {
          const v = observations[i]?.[j];
          if (!v || !lIdx.has(v)) continue;
          const obsC = lIdx.get(v)!;
          logP += Math.log(confusion[j]![trueC]![obsC]!);
        }
        probs[trueC] = logP;
      }
      const maxL = Math.max(...probs);
      const exps = probs.map((p) => Math.exp(p - maxL));
      const sumE = exps.reduce((a, b) => a + b, 0);
      q[i] = exps.map((e) => e / sumE);
    }
  }

  return {
    priors: Object.fromEntries(labels.map((l, i) => [l, priors[i]!])),
    posteriors: q.map((row) => Object.fromEntries(labels.map((l, i) => [l, row[i]!])) )
  };
}
