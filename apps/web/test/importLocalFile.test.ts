import { describe, expect, it } from "vitest";
import { buildLocalImport, readAllRowsFromFile } from "../src/features/data/importLocalFile";

describe("importLocalFile", () => {
  it("reads CSV rows and builds items", async () => {
    const file = new File(["text\nhello\nworld\n"], "sample.csv", { type: "text/csv" });
    const rows = await readAllRowsFromFile(file);
    expect(rows.length).toBe(2);
    const built = buildLocalImport("proj-1", rows, false);
    expect(built.itemCount).toBe(2);
    expect(built.items[0]?.content.text).toBe("hello");
  });
});