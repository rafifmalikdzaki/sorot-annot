import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createId } from "@sorot/core";
import { createDiskFileStore } from "../src/files/disk.js";
import { sniffMedia } from "../src/media.js";
import { TEST_DIALECTS, createTestServer, projectBody, type TestUser } from "./helpers.js";

/** Header of a PNG, enough for the type and size check. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(32);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

describe("media sniffing", () => {
  it("reads the type and size from the bytes, and refuses pages and drawings", () => {
    expect(sniffMedia(png(2, 3))).toMatchObject({ kind: "image", contentType: "image/png", width: 2, height: 3 });
    expect(sniffMedia(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>"))).toBeNull();
    expect(sniffMedia(new TextEncoder().encode("<!doctype html><html></html>"))).toBeNull();
    expect(sniffMedia(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
  });
});

describe.each(TEST_DIALECTS)("Project media (%s)", (dialect) => {
  let dir: string;
  let srv: Awaited<ReturnType<typeof createTestServer>>;
  let admin: TestUser;
  let projectId: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "sorot-media-"));
    srv = await createTestServer(dialect, createDiskFileStore(dir));
    admin = await srv.admin();
    projectId = createId();
    expect((await admin.call("PUT", `/api/store/projects/${projectId}`, projectBody(projectId))).status).toBeLessThan(300);
  });
  afterEach(async () => {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function upload(who: TestUser, bytes: Uint8Array, name = "foto.png", id = projectId) {
    const res = await who.send(`/api/projects/${id}/media`, {
      method: "POST",
      headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(name) },
      body: bytes
    });
    return { status: res.status, body: await res.json().catch(() => null) };
  }

  it("stores a picture for a manager and serves it only inside the project", async () => {
    const saved = await upload(admin, png(2, 3), "../../rahasia.png");
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ kind: "image", width: 2, height: 3, fileName: "rahasia.png" });
    const url = (saved.body as { url: string }).url;

    const mine = await admin.send(url, { method: "GET" });
    expect(mine.status).toBe(200);
    expect(mine.headers.get("content-type")).toBe("image/png");

    expect((await srv.app.request(url)).status).toBe(401);

    const other = createId();
    expect((await admin.call("PUT", `/api/store/projects/${other}`, projectBody(other))).status).toBeLessThan(300);
    const outsider = await srv.member(other, "annotator", "luar");
    expect((await outsider.send(url, { method: "GET" })).status).toBe(404);

    const reader = await srv.member(projectId, "annotator", "baca");
    expect((await reader.send(url, { method: "GET" })).status).toBe(200);
    expect((await upload(reader, png(2, 3))).status).toBe(403);

    const file = url.split("/").pop()!;
    expect((await admin.send(`/api/files/${encodeURIComponent(`p_${projectId}_${file}`)}`, { method: "GET" })).status).toBe(404);
  });

  it("refuses a file that is not a picture, sound, video or PDF", async () => {
    const bad = await upload(admin, new TextEncoder().encode("<svg></svg>"), "x.svg");
    expect(bad.status).toBe(415);
    expect((bad.body as { error: string }).error).toBe("unsupported_media");
  });

  it("says when this server has nowhere to keep files", async () => {
    const bare = await createTestServer(dialect);
    try {
      const boss = await bare.admin();
      const id = createId();
      expect((await boss.call("PUT", `/api/store/projects/${id}`, projectBody(id))).status).toBeLessThan(300);
      const res = await boss.send(`/api/projects/${id}/media`, { method: "POST", body: png(2, 3) });
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: string }).error).toBe("files_not_configured");
    } finally {
      await bare.close();
    }
  });
});
