import { describe, expect, it, vi } from "vitest";
import {
  NonUtf8EncodingError,
  createHuggingFaceSource,
  createInMemoryTextSource,
  createLocalBytesSource,
  parseRateLimitHeader,
  sampleRows
} from "../src/index.js";

describe("@sorot/sources", () => {
  it("parses CSV, TSV, JSON, and JSONL and rejects invalid UTF-8 bytes", async () => {
    const csv = createInMemoryTextSource("data.csv", "id,text,label\n1,Halo,pos\n2,Buruk,neg\n");
    const desc = await csv.describe();
    expect(desc.rowCount).toBe(2);
    expect(desc.columns).toEqual(["id", "text", "label"]);
    expect(await csv.rows(1, 1, ["text"])).toEqual([{ text: "Buruk" }]);

    const tsv = createInMemoryTextSource("data.tsv", "id\ttext\n1\tSatu\n");
    expect(await tsv.rows(0, 5)).toEqual([{ id: "1", text: "Satu" }]);

    const jsonl = createInMemoryTextSource("data.jsonl", '{"a":1}\n{"a":2}\n');
    expect(await jsonl.rows(0, 5)).toEqual([{ a: 1 }, { a: 2 }]);

    // Invalid UTF-8 sequence (0xff 0xfe)
    expect(() => createLocalBytesSource("bad.csv", new Uint8Array([0xff, 0xfe, 0x00]))).toThrow(
      NonUtf8EncodingError
    );
  });

  it("samples deterministically with head, random, and stratified strategies", () => {
    const rows = [
      { id: 1, label: "a" },
      { id: 2, label: "a" },
      { id: 3, label: "b" },
      { id: 4, label: "b" }
    ];
    expect(sampleRows(rows, 2, "head", 42)).toEqual([rows[0], rows[1]]);
    expect(sampleRows(rows, 2, "random", 42)).toEqual(sampleRows(rows, 2, "random", 42));
    const strat = sampleRows(rows, 2, "stratified", 42, "label");
    expect(new Set(strat.map((r) => r.label))).toEqual(new Set(["a", "b"]));
  });

  it("falls back through /rows -> parquet -> proxy -> sorot-pack hint and handles 429 RateLimit", async () => {
    expect(parseRateLimitHeader(new Headers({ "retry-after": "3" }))).toBe(3);
    expect(parseRateLimitHeader(new Headers({ ratelimit: "limit=100, remaining=0, t=12" }))).toBe(12);

    const onRateLimit = vi.fn();
    let rowsAttempts = 0;
    const mockFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/api/datasets/")) {
        return new Response(JSON.stringify({ sha: "rev123", cardData: { license: "cc-by-4.0" } }), {
          status: 200
        });
      }
      if (url.includes("datasets-server.huggingface.co/rows?")) {
        rowsAttempts += 1;
        if (rowsAttempts === 1) {
          return new Response("too many", {
            status: 429,
            headers: { "retry-after": "0" }
          });
        }
        return new Response("blocked", { status: 403 });
      }
      if (url.includes("/parquet?")) {
        return new Response("no range", { status: 403 });
      }
      return new Response(JSON.stringify({ rows: [{ text: "via proxy" }] }), { status: 200 });
    });

    const hf = createHuggingFaceSource({
      dataset: "demo/indo-sent",
      fetchImpl: mockFetch as typeof fetch,
      proxyBaseUrl: "https://sorot.local",
      onRateLimit,
      maxRetries: 1
    });

    const desc = await hf.describe();
    expect(desc.revision).toBe("rev123");
    expect(desc.license).toBe("cc-by-4.0");
    expect(desc.fallbackReasons?.length).toBeGreaterThanOrEqual(2);
    expect(desc.cliHint).toContain("sorot-pack");
    expect(onRateLimit).toHaveBeenCalledTimes(1);
    expect(await hf.rows(0, 1)).toEqual([{ text: "via proxy" }]);
  });
});
