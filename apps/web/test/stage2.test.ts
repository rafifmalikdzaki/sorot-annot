import { describe, expect, it } from "vitest";
import { readLesson } from "@sorot/quality";
import { filterItemsFuzzy } from "../src/features/data/fuzzy";
import { areColorsTooCloseInDeutan, contrastRatio } from "../src/features/settings/color";
import { BILINGUAL_LESSONS } from "../src/features/learn/lessons";

describe("Stage 2 web utilities & bilingual lessons", () => {
  it("enforces fuzzy search rules (exact first, <4 chars exact only, 4-7 chars 1 typo, >=8 chars 2 typos)", () => {
    const data = [
      { text: "Wifi kampus sering putus" },
      { text: "Perpustakaan sangat nyaman" },
      { text: "Kantin bersih" }
    ];
    expect(filterItemsFuzzy(data, "wfi", (x) => x.text)).toHaveLength(0); // <4 exact only
    expect(filterItemsFuzzy(data, "kamps", (x) => x.text)[0]?.text).toContain("kampus"); // 1 typo
    expect(filterItemsFuzzy(data, "perpustkaan", (x) => x.text)[0]?.text).toContain("Perpustakaan"); // 1 typo
    expect(filterItemsFuzzy(data, "prpustakaan", (x) => x.text)[0]?.text).toContain("Perpustakaan"); // 1 typo
    expect(filterItemsFuzzy(data, "perpustkan", (x) => x.text)[0]?.text).toContain("Perpustakaan"); // 2 typos on >=8 chars
  });

  it("checks WCAG 4.5:1 contrast and deuteranopia color closeness", () => {
    expect(contrastRatio("#17201D", "#FFE94D")).toBeGreaterThan(10);
    expect(contrastRatio("#FFFFFF", "#FFE94D")).toBeLessThan(4.5);
    expect(areColorsTooCloseInDeutan("#B87300", "#8A9A00")).toBe(true);
    expect(areColorsTooCloseInDeutan("#FFE94D", "#17201D")).toBe(false);
  });

  it("validates every bilingual lesson in both id and en via @sorot/quality readLesson", () => {
    const validTargets = ["pens", "text", "send", "review", "overlap", "kappa"];
    for (const entry of BILINGUAL_LESSONS) {
      expect(readLesson(entry.idLesson, validTargets), `id lesson ${entry.id}`).toEqual([]);
      expect(readLesson(entry.enLesson, validTargets), `en lesson ${entry.id}`).toEqual([]);
    }
  });
});
