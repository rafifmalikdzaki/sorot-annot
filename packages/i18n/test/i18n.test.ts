import { describe, expect, it } from "vitest";
import {
  checkLocaleParity,
  createSorotI18n,
  detectInitialLocale,
  formatDate,
  formatNumber
} from "../src/index.js";

describe("@sorot/i18n", () => {
  it("has 100% key, non-empty, and placeholder parity between id and en", () => {
    const report = checkLocaleParity();
    expect(report).toEqual({
      ok: true,
      missingInEn: [],
      missingInId: [],
      emptyKeys: [],
      placeholderMismatches: []
    });
  });

  it("formats numbers using locale separators (0,74 in id vs 0.74 in en) and dates with timezone", () => {
    expect(formatNumber(0.74, "id", { minimumFractionDigits: 2 })).toBe("0,74");
    expect(formatNumber(0.74, "en", { minimumFractionDigits: 2 })).toBe("0.74");

    const dId = formatDate("2026-12-30T07:00:00.000Z", "id", "Asia/Jakarta");
    const dEn = formatDate("2026-12-30T07:00:00.000Z", "en", "UTC");
    expect(dId).toContain("WIB");
    expect(dEn).toContain("UTC");
  });

  it("respects saved preference over browser language and interpolates ICU-style placeholders", async () => {
    expect(detectInitialLocale("id", "en-US")).toBe("id");
    expect(detectInitialLocale(null, "en-GB")).toBe("en");
    expect(detectInitialLocale(null, "id-ID")).toBe("id");

    const i18n = createSorotI18n("id");
    expect(i18n.t("home:annotatorHeading", { remaining: 12 })).toBe("Tinggal 12 sampel lagi");
    await i18n.changeLanguage("en");
    expect(i18n.t("home:annotatorHeading", { remaining: 12 })).toBe("12 items left");
  });
});
