import { describe, expect, it } from "vitest";
import { parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { parquetWriteBuffer } from "hyparquet-writer";

describe("Stage 6c big data partial Parquet access (100k rows -> item 90,000)", () => {
  it("opens row 90,000 of a 100,000-row Parquet buffer reading only a small fraction of bytes", async () => {
    const N = 100_000;
    const ids = Array.from({ length: N }, (_, i) => `item-${i}`);
    const texts = Array.from({ length: N }, (_, i) => `Sample text row number ${i} for partial read verification.`);

    const buf = parquetWriteBuffer({
      rowGroupSize: 500,
      columnData: [
        { name: "id", data: ids, type: "STRING" },
        { name: "text", data: texts, type: "STRING" }
      ]
    });

    let bytesRead = 0;
    const file = {
      byteLength: buf.byteLength,
      async slice(start: number, end?: number) {
        const s = Math.max(0, start);
        const e = end !== undefined ? Math.min(buf.byteLength, end) : buf.byteLength;
        bytesRead += e - s;
        return buf.slice(s, e);
      }
    };

    const meta = await parquetMetadataAsync(file);
    expect(Number(meta.num_rows)).toBe(N);
    expect(meta.row_groups.length).toBeGreaterThanOrEqual(20);
    const bytesAfterMeta = bytesRead;

    const rows = (await parquetReadObjects({
      file,
      metadata: meta,
      compressors,
      rowStart: 90_000,
      rowEnd: 90_001,
      columns: ["id", "text"]
    })) as Array<{ id: string; text: string }>;

    const dataBytesRead = bytesRead - bytesAfterMeta;
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe("item-90000");
    // Data bytes for row 90,000 must be a tiny fraction of the full 100k file
    expect(dataBytesRead).toBeLessThan(buf.byteLength * 0.1);
  });
});
