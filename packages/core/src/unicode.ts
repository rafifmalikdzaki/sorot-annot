export function toCodePoints(text: string): string[] {
  return Array.from(text);
}

export function codePointLength(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i);
    if (cp === undefined) break;
    i += cp > 0xffff ? 2 : 1;
    count += 1;
  }
  return count;
}

export function sliceByCodePoints(text: string, start: number, end: number): string {
  if (start < 0 || end < start) return "";
  const cps = toCodePoints(text);
  return cps.slice(start, end).join("");
}

export function extractQuote(text: string, start: number, end: number): string {
  return sliceByCodePoints(text, start, end);
}

export type QuoteVerificationResult =
  | { valid: true; quote: string }
  | {
      valid: false;
      reason: "out_of_bounds" | "invalid_range" | "quote_mismatch";
      expected: string;
      actual: string;
    };

export function verifyQuote(
  text: string,
  start: number,
  end: number,
  expectedQuote: string
): QuoteVerificationResult {
  if (!Number.isInteger(start) || !Number.isInteger(end) || end <= start || start < 0) {
    return {
      valid: false,
      reason: "invalid_range",
      expected: expectedQuote,
      actual: ""
    };
  }
  const len = codePointLength(text);
  if (end > len) {
    return {
      valid: false,
      reason: "out_of_bounds",
      expected: expectedQuote,
      actual: ""
    };
  }
  const actual = sliceByCodePoints(text, start, end);
  if (actual !== expectedQuote) {
    return {
      valid: false,
      reason: "quote_mismatch",
      expected: expectedQuote,
      actual
    };
  }
  return { valid: true, quote: actual };
}
