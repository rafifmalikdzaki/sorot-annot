import { describe, expect, it } from "vitest";
import golden from "../fixtures/golden-metrics.json" with { type: "json" };
import {
  FormulaError,
  blandAltman,
  bootstrapCI,
  boxMatchingF1,
  cer,
  chrf,
  cohenKappa,
  cuboidIoU3D,
  dawidSkene,
  FORMULA_FUNCTIONS,
  compileFormula,
  evaluateByGroup,
  evaluateFormula,
  eventF1,
  fleissKappa,
  gwetAC1,
  hierarchicalKappa,
  icc,
  krippendorffAlpha,
  maskDiceIoU,
  mcnemar,
  oks,
  pabak,
  percentAgreement,
  permutationTest,
  qaScore,
  rougeL,
  spanF1,
  symmetricEditDistance,
  weightedKappa,
  wer
} from "../src/index.js";

describe("@sorot/metrics golden fixture parity (tol 1e-6)", () => {
  it("matches golden categorical agreement metrics within 1e-6", () => {
    const po = percentAgreement(golden.pairA, golden.pairB);
    expect(po.defined && po.value).toBeCloseTo(golden.percentAgreement, 6);

    const k = cohenKappa(golden.pairA, golden.pairB);
    expect(k.defined && k.value).toBeCloseTo(golden.cohenKappa, 6);

    const p = pabak(golden.pairA, golden.pairB);
    expect(p.defined && p.value).toBeCloseTo(golden.pabak, 6);

    const ac1 = gwetAC1(golden.pairA, golden.pairB);
    expect(ac1.defined && ac1.value).toBeCloseTo(golden.gwetAC1, 6);

    const fl = fleissKappa(golden.fleissRows);
    expect(fl.defined && fl.value).toBeCloseTo(golden.fleissKappa, 6);

    const wk = weightedKappa(golden.weightedA, golden.weightedB, "quadratic");
    expect(wk.defined && wk.value).toBeCloseTo(golden.weightedKappaQuadratic, 6);

    const ka = krippendorffAlpha(golden.krippUnits, "nominal");
    expect(ka.defined && ka.value).toBeCloseTo(golden.krippendorffAlphaNominal, 6);
  });

  it("returns { defined: false, reason } on single-class or zero-denominator edge cases (never NaN/0)", () => {
    const single = cohenKappa(["pos", "pos", "pos"], ["pos", "pos", "pos"]);
    expect(single.defined).toBe(false);
    expect(percentAgreement([], []).defined).toBe(false);
    expect(icc([[5, 5], [5, 5]], "ICC(2,1)").defined).toBe(false);
  });

  it("computes hierarchical kappa per level, numeric ICC/Bland-Altman, and structured metrics", () => {
    const hk = hierarchicalKappa(
      [["hewan", "mamalia"], ["hewan", "burung"], ["tanaman", "bunga"]],
      [["hewan", "mamalia"], ["hewan", "mamalia"], ["tanaman", "bunga"]]
    );
    expect(hk[1]?.defined && hk[1].value).toBeCloseTo(1, 6);
    expect(hk[2]?.defined && hk[2].value).toBeLessThan(1);

    const iccRes = icc([[1, 1.1], [2, 2.2], [3, 2.9], [4, 4.1]], "ICC(2,1)");
    expect(iccRes.defined && iccRes.model).toBe("ICC(2,1)");
    expect(iccRes.defined && iccRes.value).toBeGreaterThan(0.95);

    const ba = blandAltman([10, 20, 30], [11, 19, 31]);
    expect(ba.defined).toBe(true);

    expect(spanF1([{ label: "PER", start: 0, end: 4 }], [{ label: "PER", start: 0, end: 4 }], "exact")).toMatchObject({ defined: true, value: 1 });
    expect(spanF1([{ label: "PER", start: 0, end: 4 }], [{ label: "PER", start: 2, end: 6 }], "overlap")).toMatchObject({ defined: true, value: 0.5 });

    expect(boxMatchingF1([{ label: "car", x: 0, y: 0, w: 10, h: 10 }], [{ label: "car", x: 0, y: 0, w: 10, h: 10 }])).toMatchObject({ defined: true, value: 1 });
    expect(maskDiceIoU([1, 1, 0, 0], [1, 0, 1, 0]).dice).toMatchObject({ defined: true, value: 0.5 });

    expect(cer("halo", "halo")).toMatchObject({ defined: true, value: 0 });
    expect(wer("wifi kampus lambat", "wifi lambat")).toMatchObject({ defined: true, value: 1 / 3 });
    const sym1 = symmetricEditDistance("abc", "abcd");
    const sym2 = symmetricEditDistance("abcd", "abc");
    expect(sym1.defined && sym2.defined && sym1.value === sym2.value).toBe(true);
    expect(qaScore("Malang Jawa Timur", "malang, jawa timur")).toEqual({ em: 1, f1: 1 });
    expect(rougeL("a b c d", "a c d").defined).toBe(true);
    expect(chrf("wifi kampus lambat", "wifi kampus cepat").defined).toBe(true);
    expect(eventF1([1.0, 5.0], [1.1, 5.05], 0.2)).toMatchObject({ defined: true, value: 1 });
    expect(cuboidIoU3D({ x: 0, y: 0, z: 0, l: 2, w: 2, h: 2 }, { x: 0, y: 0, z: 0, l: 2, w: 2, h: 2 })).toBeCloseTo(1, 6);
    expect(oks([[10, 10, 2]], [[10, 10, 2]], 100)).toMatchObject({ defined: true, value: 1 });
  });

  it("computes bootstrap CI, permutation test, McNemar, and Dawid-Skene", () => {
    const ci = bootstrapCI(golden.pairA.length, (idxs) =>
      cohenKappa(
        idxs.map((i) => golden.pairA[i]!),
        idxs.map((i) => golden.pairB[i]!)
      ),
      { iterations: 200, seed: 7 }
    );
    expect(ci).not.toBeNull();
    expect(ci![0]).toBeLessThanOrEqual(golden.cohenKappa + 0.05);
    expect(ci![1]).toBeGreaterThanOrEqual(golden.cohenKappa - 0.05);

    expect(mcnemar([true, true, false, false], [true, false, true, false]).defined).toBe(true);
    expect(permutationTest([1, 2, 3], [1, 2, 3]).pValue).toBeCloseTo(1, 1);

    const ds = dawidSkene(
      [["pos", "pos", "neg"], ["neg", "neg", "neg"], ["pos", "pos", "pos"]],
      ["pos", "neg"]
    );
    expect(ds.posteriors[0]!.pos).toBeGreaterThan(0.5);
  });

  it("evaluates LoD formulas, LaTeX subset, and rejects unknown LaTeX commands with position", () => {
    const rows = [
      { fakultas: "FILKOM", A: "pos", B: "pos", score: 4 },
      { fakultas: "FILKOM", A: "neg", B: "neg", score: 2 },
      { fakultas: "FEB", A: "pos", B: "neg", score: 3 },
      { fakultas: "FEB", A: "neg", B: "pos", score: 5 }
    ];

    const fixed = evaluateFormula("{FIXED [fakultas] : KAPPA([A],[B])}", rows, "lod");
    expect(fixed.defined && fixed.value).toBeCloseTo(1, 6);

    const cond = evaluateFormula("IF AVG([score]) > 3 THEN 1 ELSE 0 END", rows, "lod");
    expect(cond).toEqual({ defined: true, value: 1 });

    const latex = evaluateFormula("\\frac{p_o - p_e}{1 - p_e}", [{ p_o: 0.8, p_e: 0.5 }], "latex");
    expect(latex.defined && latex.value).toBeCloseTo(0.6, 6);

    expect(() => evaluateFormula("\\bogus{x}", rows, "latex")).toThrow(FormulaError);
  });
});

describe("formulas on groups", () => {
  // v1 differs in 28 of 100 rows, v2 in none: 0.14 above and below the project's 0.14.
  const rows = Array.from({ length: 200 }, (_, i) => ({ guideline: i < 100 ? "v1" : "v2", differs: i < 28 ? 1 : 0, A: i % 3 ? "x" : "y", B: i < 28 ? "z" : i % 3 ? "x" : "y" }));
  const [v1, v2] = ["v1", "v2"].map((g) => rows.filter((r) => r.guideline === g)) as [typeof rows, typeof rows];
  const cols = ["guideline", "differs", "A", "B"];

  it("keeps FIXED on the whole project while the group changes", () => {
    const run = compileFormula("AVG([differs]) - {FIXED : AVG([differs])}", cols);
    expect(run(v1, rows).value).toBeCloseTo(0.14);
    expect(run(v2, rows).value).toBeCloseTo(-0.14);
    expect(run(rows, rows).value).toBeCloseTo(0);
    expect(compileFormula("{FIXED [guideline] : AVG([differs])}", cols)(v2, rows).value).toBe(0);
    expect(compileFormula("SUM([differs] - {FIXED : AVG([differs])})", cols)(v1, rows).value).toBeCloseTo(14);
  });

  it("gives each group a value and a range around it", () => {
    const [a, b] = evaluateByGroup("AVG([differs]) - {FIXED : AVG([differs])}", rows, cols, { by: "guideline" });
    expect([a!.name, a!.n, b!.name, b!.n]).toEqual(["v1", 100, "v2", 100]);
    expect(a!.range![0]).toBeLessThan(0.14);
    expect(a!.range![1]).toBeGreaterThan(0.14);
    expect(b!.range![1]).toBeLessThan(0);
  });

  it("offers alpha and Fleiss, in LaTeX too", () => {
    const alpha = compileFormula("ALPHA([A], [B])", cols)(rows);
    expect(alpha.defined).toBe(true);
    expect(compileFormula("\\alpha", cols, "latex")(rows)).toEqual(alpha);
    expect(compileFormula("FLEISS([A], [B])", cols)(rows).value).toBeLessThan(1);
  });

  it("runs every function it offers", () => {
    for (const fn of FORMULA_FUNCTIONS) {
      const two = ["KAPPA", "AC1", "PABAK", "AGREE", "ALPHA", "FLEISS"].includes(fn);
      const wrapped = ["SQRT", "LOG", "EXP", "ABS"].includes(fn);
      const source = two ? `${fn}([A], [B])` : wrapped ? `${fn}(AVG([differs]))` : `${fn}([differs])`;
      expect(compileFormula(source, cols)(rows).defined, fn).toBe(true);
    }
  });

  it("names a wrong column or function before running, and refuses what it cannot do", () => {
    expect(() => compileFormula("KAPPA([A], [C])", cols)).toThrow(/Unknown column "\[C\]"/);
    expect(() => compileFormula("KAPA([A], [B])", cols)).toThrow(/Unknown function "KAPA"/);
    expect(() => compileFormula("{EXCLUDE [A] : AVG([differs])}", cols)).toThrow(/not supported/);
  });

  it("works out a fixed part once, not once per row", () => {
    const many = Array.from({ length: 4000 }, (_, i) => rows[i % 200]!);
    const run = compileFormula("AVG([differs] - {FIXED [guideline] : AVG([differs])})", cols);
    const t = Date.now();
    for (let i = 0; i < 20; i += 1) run(many, many);
    expect(Date.now() - t).toBeLessThan(2000);
  });
});
