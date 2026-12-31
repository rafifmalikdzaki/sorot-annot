import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync, createWriteStream } from "node:fs";
import { finished } from "node:stream/promises";
import { dirname, join, resolve } from "node:path";
import type { FileStorePort, StoredFileMeta } from "./port.js";

function safeResolve(root: string, key: string): string {
  const base = resolve(root);
  const full = resolve(base, key.replace(/^\/+/, ""));
  if (!full.startsWith(`${base}/`) && full !== base) {
    throw new Error("Path traversal blocked");
  }
  return full;
}

export function createDiskFileStore(rootDir: string): FileStorePort {
  mkdirSync(rootDir, { recursive: true, mode: 0o700 });

  return {
    kind: "disk",
    async put(key, data, contentType): Promise<StoredFileMeta> {
      const target = safeResolve(rootDir, key);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      writeFileSync(target, data, { mode: 0o600 });
      writeFileSync(`${target}.meta.json`, JSON.stringify({ contentType }), { mode: 0o600 });
      return { key, size: data.byteLength, contentType };
    },
    async putStream(key, chunks, contentType): Promise<StoredFileMeta> {
      const target = safeResolve(rootDir, key);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      const out = createWriteStream(target, { mode: 0o600 });
      let size = 0;
      try {
        for await (const chunk of chunks) {
          size += chunk.byteLength;
          if (!out.write(chunk)) {
            await new Promise<void>((resolve, reject) => {
              out.once("drain", resolve);
              out.once("error", reject);
            });
          }
        }
        out.end();
        await finished(out);
      } catch (err) {
        out.destroy();
        throw err;
      }
      writeFileSync(`${target}.meta.json`, JSON.stringify({ contentType }), { mode: 0o600 });
      return { key, size, contentType };
    },
    async append(key, data, contentType): Promise<StoredFileMeta> {
      const target = safeResolve(rootDir, key);
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
      if (!existsSync(target)) writeFileSync(target, data, { mode: 0o600 });
      else appendFileSync(target, data);
      writeFileSync(`${target}.meta.json`, JSON.stringify({ contentType }), { mode: 0o600 });
      return { key, size: statSync(target).size, contentType };
    },
    async get(key, range) {
      const target = safeResolve(rootDir, key);
      if (!existsSync(target)) return null;
      const totalSize = statSync(target).size;
      if (range) {
        const end = range.end !== undefined ? Math.min(range.end + 1, totalSize) : totalSize;
        const length = Math.max(0, end - range.start);
        const slice = Buffer.alloc(length);
        const fd = openSync(target, "r");
        try {
          readSync(fd, slice, 0, length, range.start);
        } finally {
          closeSync(fd);
        }
        let rangedType = "application/octet-stream";
        if (existsSync(`${target}.meta.json`)) {
          try {
            rangedType = (JSON.parse(readFileSync(`${target}.meta.json`, "utf8")) as { contentType?: string }).contentType ?? rangedType;
          } catch {
            // Ignore invalid metadata sidecar
          }
        }
        return { data: new Uint8Array(slice), totalSize, contentType: rangedType };
      }
      const all = readFileSync(target);
      let contentType = "application/octet-stream";
      if (existsSync(`${target}.meta.json`)) {
        try {
          contentType = (JSON.parse(readFileSync(`${target}.meta.json`, "utf8")) as { contentType?: string })
            .contentType ?? contentType;
        } catch {
          // Ignore invalid metadata sidecar
        }
      }
      return { data: new Uint8Array(all), totalSize, contentType };
    },
    async delete(key) {
      const target = safeResolve(rootDir, key);
      if (existsSync(target)) rmSync(target);
      if (existsSync(`${target}.meta.json`)) rmSync(`${target}.meta.json`);
    },
    async signedUrl(key) {
      return `/api/files/${encodeURIComponent(key)}`;
    }
  };
}
