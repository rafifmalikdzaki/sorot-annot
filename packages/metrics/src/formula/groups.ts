import { compileFormula, type EvalResult, type FormulaRow } from "./evaluator.js";

export interface GroupValue {
  name: string;
  n: number;
  result: EvalResult;
  /** 95% range from repeating the calculation on rows drawn again at random; null when there is too little to go on. */
  range: [number, number] | null;
}

function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Runs a formula on each group of rows. Without `by` there is one group with every row. Throws FormulaError. */
export function evaluateByGroup(
  source: string,
  rows: readonly FormulaRow[],
  columns: readonly string[],
  options: { language?: "lod" | "latex"; by?: string | null; repeats?: number } = {}
): GroupValue[] {
  const { language = "lod", by = null, repeats = 200 } = options;
  const run = compileFormula(source, columns, language);
  const split = (list: readonly FormulaRow[]) => {
    const groups = new Map<string, FormulaRow[]>();
    for (const r of list) {
      const key = by ? String(r[by] ?? "") : "";
      const group = groups.get(key);
      if (group) group.push(r);
      else groups.set(key, [r]);
    }
    return groups;
  };
  const real = [...split(rows)].sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
  const samples = new Map<string, number[]>(real.map(([name]) => [name, []]));
  const random = seeded(42);
  // Rows are drawn from the whole project first, so FIXED parts vary along with the groups.
  for (let i = 0; i < repeats && rows.length > 1; i += 1) {
    const drawn = rows.map(() => rows[Math.floor(random() * rows.length)]!);
    for (const [name, group] of split(drawn)) {
      const { value, defined } = run(group, drawn);
      if (defined && typeof value === "number") samples.get(name)!.push(value);
    }
  }
  return real.map(([name, group]) => {
    const sorted = samples.get(name)!.sort((a, b) => a - b);
    const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
    return { name, n: group.length, result: run(group, rows), range: sorted.length >= repeats / 2 && sorted.length > 0 ? [at(0.025), at(0.975)] : null };
  });
}
