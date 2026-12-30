import type { MetricValue } from "./types.js";

/**
 * ICC(2,1) two-way random effects, absolute agreement, single rater.
 * Model name is always attached to the returned value per specification.
 */
export function icc(
  matrix: readonly (readonly number[])[],
  model: "ICC(2,1)" | "ICC(3,1)" = "ICC(2,1)"
): MetricValue {
  const n = matrix.length;
  if (n < 2) return { defined: false, reason: "need_at_least_2_items", n, model };
  const k = matrix[0]?.length ?? 0;
  if (k < 2) return { defined: false, reason: "need_at_least_2_raters", n, model };
  if (matrix.some((r) => r.length !== k)) {
    return { defined: false, reason: "unequal_rater_counts", n, model };
  }

  let grandSum = 0;
  for (const row of matrix) for (const v of row) grandSum += v;
  const grandMean = grandSum / (n * k);

  let ssRows = 0;
  for (const row of matrix) {
    const mean = row.reduce((a, b) => a + b, 0) / k;
    ssRows += k * (mean - grandMean) ** 2;
  }

  let ssCols = 0;
  for (let j = 0; j < k; j += 1) {
    let colSum = 0;
    for (let i = 0; i < n; i += 1) colSum += matrix[i]![j]!;
    const colMean = colSum / n;
    ssCols += n * (colMean - grandMean) ** 2;
  }

  let ssTotal = 0;
  for (const row of matrix) {
    for (const v of row) ssTotal += (v - grandMean) ** 2;
  }

  const ssErr = Math.max(0, ssTotal - ssRows - ssCols);
  const msR = ssRows / (n - 1);
  const msC = ssCols / (k - 1);
  const msE = ssErr / ((n - 1) * (k - 1));

  const denom =
    model === "ICC(2,1)"
      ? msR + (k - 1) * msE + (k * (msC - msE)) / n
      : msR + (k - 1) * msE;

  if (Math.abs(denom) < 1e-12) {
    return { defined: false, reason: "zero_variance", n, model };
  }

  return { defined: true, value: (msR - msE) / denom, n, model };
}

export interface BlandAltmanResult {
  defined: boolean;
  reason?: string;
  n: number;
  meanDiff: number;
  sdDiff: number;
  loaLow: number;
  loaHigh: number;
}

export function blandAltman(a: readonly number[], b: readonly number[]): BlandAltmanResult {
  const diffs: number[] = [];
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const va = a[i];
    const vb = b[i];
    if (va === undefined || vb === undefined || !Number.isFinite(va) || !Number.isFinite(vb)) continue;
    diffs.push(va - vb);
  }
  const n = diffs.length;
  if (n < 2) {
    return {
      defined: false,
      reason: "need_at_least_2_pairs",
      n,
      meanDiff: 0,
      sdDiff: 0,
      loaLow: 0,
      loaHigh: 0
    };
  }
  const meanDiff = diffs.reduce((x, y) => x + y, 0) / n;
  const variance = diffs.reduce((acc, d) => acc + (d - meanDiff) ** 2, 0) / (n - 1);
  const sdDiff = Math.sqrt(variance);
  return {
    defined: true,
    n,
    meanDiff,
    sdDiff,
    loaLow: meanDiff - 1.96 * sdDiff,
    loaHigh: meanDiff + 1.96 * sdDiff
  };
}
