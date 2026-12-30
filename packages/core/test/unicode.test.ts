import { describe, expect, it } from "vitest";
import {
  codePointLength,
  extractQuote,
  sliceByCodePoints,
  verifyQuote
} from "../src/unicode.js";

describe("unicode code-point indexing", () => {
  it("counts and slices ASCII, emoji, and combining characters by code point", () => {
    // 'A' (1), '😀' (1 cp, 2 UTF-16), 'e\u0301' (2 cp), 'B' (1) => 5 code points
    const text = "A😀e\u0301B";
    expect(codePointLength(text)).toBe(5);
    expect(sliceByCodePoints(text, 1, 2)).toBe("😀");
    expect(sliceByCodePoints(text, 2, 4)).toBe("e\u0301");
    expect(extractQuote(text, 0, 5)).toBe(text);
  });

  it("verifies matching quotes and flags mismatches without silently shifting", () => {
    const text = "Wifi kampus 📶 lambat sekali";
    const quote = extractQuote(text, 12, 13);
    expect(quote).toBe("📶");

    const ok = verifyQuote(text, 12, 13, "📶");
    expect(ok.valid).toBe(true);

    const broken = verifyQuote("Wifi kampus lambat sekali", 12, 13, "📶");
    expect(broken.valid).toBe(false);
    if (!broken.valid) {
      expect(broken.actual).toBe("l");
      expect(broken.expected).toBe("📶");
    }
  });

  it("rejects out-of-range or inverted offsets", () => {
    expect(verifyQuote("halo", 3, 2, "").valid).toBe(false);
    expect(verifyQuote("halo", -1, 2, "ha").valid).toBe(false);
    expect(verifyQuote("halo", 0, 10, "halo").valid).toBe(false);
  });
});
