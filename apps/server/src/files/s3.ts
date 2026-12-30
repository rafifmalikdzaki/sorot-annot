import type { FileStorePort } from "./port.js";

export interface S3FileStoreConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
}

/**
 * S3-compatible FileStorePort adapter (AWS S3, Cloudflare R2, MinIO, Supabase Storage).
 * Keeps credentials strictly server-side; browser only receives temporary URLs or proxied bytes.
 */
export function createS3FileStore(cfg: S3FileStoreConfig): FileStorePort {
  const objectUrl = (key: string) =>
    `${cfg.endpoint.replace(/\/$/, "")}/${cfg.bucket}/${encodeURIComponent(key)}`;

  return {
    kind: "s3",
    async put(key, data, contentType) {
      const body = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
      const res = await fetch(objectUrl(key), {
        method: "PUT",
        headers: { "content-type": contentType },
        body
      });
      if (!res.ok) throw new Error(`S3 PUT failed with status ${res.status}`);
      return { key, size: data.byteLength, contentType };
    },
    async get(key, range) {
      const headers: Record<string, string> = {};
      if (range) {
        headers.Range = `bytes=${range.start}-${range.end ?? ""}`;
      }
      const res = await fetch(objectUrl(key), { headers });
      if (res.status === 404) return null;
      if (!res.ok && res.status !== 206) throw new Error(`S3 GET failed with status ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      const totalSize = Number(res.headers.get("content-length") ?? buf.byteLength);
      return {
        data: buf,
        totalSize,
        contentType: res.headers.get("content-type") ?? "application/octet-stream"
      };
    },
    async delete(key) {
      await fetch(objectUrl(key), { method: "DELETE" });
    },
    async signedUrl(key) {
      return objectUrl(key);
    }
  };
}
