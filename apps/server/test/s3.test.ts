import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { createS3FileStore } from "../src/files/s3.js";

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

describe("signed S3 store", () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => {
    await close?.();
    close = undefined;
  });

  it("signs writes, reads a byte range, and returns a short-lived URL without the secret", async () => {
    const objects = new Map<string, { body: Buffer; type: string }>();
    const seen: string[] = [];
    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const auth = req.headers.authorization ?? "";
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (!auth.startsWith("AWS4-HMAC-SHA256 ") && !url.searchParams.has("X-Amz-Signature")) {
        res.statusCode = 403;
        res.end("unsigned");
        return;
      }
      seen.push(auth || url.searchParams.get("X-Amz-Signature") || "");
      const key = decodeURIComponent(url.pathname.replace(/^\/sorot\/?/, ""));
      if (req.method === "HEAD" && url.pathname === "/sorot") {
        res.statusCode = 200;
        res.end();
        return;
      }
      if (req.method === "PUT") {
        objects.set(key, { body: await readBody(req), type: String(req.headers["content-type"] ?? "application/octet-stream") });
        res.statusCode = 200;
        res.end();
        return;
      }
      if (req.method === "GET") {
        const found = objects.get(key);
        if (!found) {
          res.statusCode = 404;
          res.end();
          return;
        }
        const range = String(req.headers.range ?? "");
        const match = /bytes=(\d+)-(\d*)/.exec(range);
        const start = match ? Number(match[1]) : 0;
        const end = match?.[2] ? Number(match[2]) : found.body.length - 1;
        const slice = found.body.subarray(start, end + 1);
        res.statusCode = match ? 206 : 200;
        res.setHeader("content-type", found.type);
        res.setHeader("content-length", String(slice.length));
        if (match) res.setHeader("content-range", `bytes ${start}-${end}/${found.body.length}`);
        res.end(slice);
        return;
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    close = () => new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));

    const store = createS3FileStore({
      endpoint: `http://127.0.0.1:${address.port}`,
      bucket: "sorot",
      accessKeyId: "sorot",
      secretAccessKey: "secret-key-for-test",
      region: "us-east-1"
    });
    await store.ensureReady?.();
    const bytes = new TextEncoder().encode("abcdefghij");
    await store.put("d_demo/rows.bin", bytes, "application/octet-stream");
    const ranged = await store.get("d_demo/rows.bin", { start: 2, end: 5 });
    expect(ranged?.data).toEqual(new TextEncoder().encode("cdef"));
    expect(ranged?.totalSize).toBe(10);
    const url = await store.signedUrl("d_demo/rows.bin", 60);
    expect(url).toContain("X-Amz-Signature=");
    expect(url).not.toContain("secret-key-for-test");
    expect(seen.length).toBeGreaterThan(0);
  });
});
