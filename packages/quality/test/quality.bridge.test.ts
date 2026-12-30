import { describe, expect, it } from "vitest";
import { agreementSet, forBrowser, grade, plant, wilson } from "../quality.mjs";

describe("@sorot/quality TypeScript bridge", () => {
  it("strips test flags via forBrowser and preserves grade/wilson/agreementSet contracts", () => {
    const queue = Array.from({ length: 20 }, (_, i) => `item-${i}`);
    const planted = plant(queue, [{ id: "gold-1", by: "org" }], {
      every: 10,
      user: "ann-1",
      project: "proj-1"
    });
    expect(planted.some((x) => x.test === true)).toBe(true);
    const safe = forBrowser(planted);
    expect(JSON.stringify(safe)).not.toContain('"test"');

    expect(grade({ type: "choice", answer: "positif" }, "positif").ok).toBe(true);
    const [lo, hi] = wilson(8, 10);
    expect(lo).toBeCloseTo(0.4902, 3);
    expect(hi).toBeCloseTo(0.9433, 3);

    const set1 = agreementSet(queue, { size: 5, project: "p1" });
    const set2 = agreementSet([...queue].reverse(), { size: 5, project: "p1" });
    expect(set1).toEqual(set2);
  });
});
