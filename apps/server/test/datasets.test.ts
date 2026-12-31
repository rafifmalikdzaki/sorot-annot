import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parquetWriteBuffer } from "hyparquet-writer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createId } from "@sorot/core";
import { createDiskFileStore } from "../src/files/disk.js";
import { TEST_DIALECTS, createTestServer, projectBody, type TestUser } from "./helpers.js";

function parquetOf(rows: number): Uint8Array {
  const text = Array.from({ length: rows }, (_, i) => `row ${i} text`);
  const id = Array.from({ length: rows }, (_, i) => `r${i}`);
  return new Uint8Array(
    parquetWriteBuffer({
      rowGroupSize: 1000,
      columnData: [
        { name: "id", data: id, type: "STRING" },
        { name: "text", data: text, type: "STRING" }
      ]
    })
  );
}

describe.each(TEST_DIALECTS)("Parquet dataset sources (%s)", (dialect) => {
  let dir: string;
  let srv: Awaited<ReturnType<typeof createTestServer>>;
  let admin: TestUser;
  let projectId: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "sorot-data-"));
    srv = await createTestServer(dialect, createDiskFileStore(dir));
    admin = await srv.admin();
    projectId = createId();
    await admin.call("PUT", `/api/store/projects/${projectId}`, projectBody(projectId));
  });
  afterEach(async () => {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("keeps rows in Parquet until a labeler claims them, and still opens a claimed row after the file is removed", async () => {
    const bytes = parquetOf(100_000);
    const uploaded = await admin.send(`/api/projects/${projectId}/sources/upload`, {
      method: "POST",
      headers: { "content-type": "application/vnd.apache.parquet" },
      body: bytes
    });
    expect(uploaded.status).toBe(200);
    const probe = (await uploaded.json()) as { sourceId: string; rowCount: number; columns: string[] };
    expect(probe.rowCount).toBe(100_000);
    expect(probe.columns).toContain("text");

    const registered = await admin.call("POST", `/api/projects/${projectId}/sources`, {
      sourceId: probe.sourceId,
      kind: "local_file",
      ref: "rows.parquet",
      revision: "1",
      columnsMap: { text: "text", externalId: "id" }
    });
    expect(registered.status).toBe(200);

    const stored = await srv.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE project_id = ?", [projectId]);
    expect(Number(stored?.n ?? 0)).toBe(0);

    const jobId = registered.body.jobId as string;
    for (let i = 0; i < 600; i += 1) {
      const step = await admin.call("POST", `/api/jobs/${jobId}/step`);
      if (step.body.status === "done") break;
    }
    const found = await admin.call("GET", `/api/store/projects/${projectId}/item-page?limit=5&q=row%2090000`);
    expect(found.status).toBe(200);
    expect(found.body.items.some((item: { content: { text: string } }) => item.content.text === "row 90000 text")).toBe(true);

    const first = await admin.call("GET", `/api/store/projects/${projectId}/item-page?limit=2&after=0`);
    expect(first.status).toBe(200);
    expect(first.body.total).toBe(100_000);
    expect(first.body.items[0].content.text).toBe("row 0 text");

    const later = await admin.call("GET", `/api/store/projects/${projectId}/item-page?limit=1&after=90000`);
    expect(later.body.items[0].content.text).toBe("row 90000 text");
    expect(later.body.positions[0]).toBe(90000);

    const ani = await srv.member(projectId, "annotator", "ani");
    const queue = await ani.call("POST", `/api/projects/${projectId}/label-next`, { claim: true });
    expect(queue.status).toBe(200);
    expect(queue.body.items.length).toBeGreaterThan(0);
    const claimedId = queue.body.items[0].id as string;
    const afterClaim = await srv.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE project_id = ?", [projectId]);
    expect(Number(afterClaim?.n ?? 0)).toBe(queue.body.items.length + 1);

    const source = await srv.db.get<{ data_json: string }>("SELECT data_json FROM dataset_sources WHERE project_id = ?", [projectId]);
    const key = (JSON.parse(source!.data_json) as { objectKey: string }).objectKey;
    await createDiskFileStore(dir).delete(key);

    const opened = await ani.call("GET", `/api/store/items/${claimedId}`);
    expect(opened.status).toBe(200);
    expect(opened.body.content.text).toBe(queue.body.items[0].content.text);
  }, 60_000);
});
