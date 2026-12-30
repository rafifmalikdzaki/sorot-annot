import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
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
    async get(key, range) {
      const target = safeResolve(rootDir, key);
      if (!existsSync(target)) return null;
      const totalSize = statSync(target).size;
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
      if (range) {
        const end = range.end !== undefined ? Math.min(range.end + 1, totalSize) : totalSize;
        return {
          data: new Uint8Array(all.subarray(range.start, end)),
          totalSize,
          contentType
        };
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
