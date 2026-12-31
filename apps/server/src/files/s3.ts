import type { ByteRange, FileStorePort, StoredFileMeta } from "./port.js";
import { signS3 } from "./sigv4.js";

export interface S3FileStoreConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  region?: string;
}

const PART = 8 * 1024 * 1024;

/**
 * S3-compatible FileStorePort adapter (AWS S3, Cloudflare R2, RustFS, MinIO, Supabase Storage).
 * Credentials stay on the server. Browsers get a short-lived signed URL, or bytes through Sorot.
 */
export function createS3FileStore(cfg: S3FileStoreConfig): FileStorePort {
  const region = cfg.region && cfg.region !== "auto" ? cfg.region : "us-east-1";
  const endpoint = cfg.endpoint.replace(/\/$/, "");

  const objectUrl = (key: string, query = "") => {
    const path = key
      .split("/")
      .filter(Boolean)
      .map((part) => encodeURIComponent(part))
      .join("/");
    return new URL(`${endpoint}/${encodeURIComponent(cfg.bucket)}/${path}${query}`);
  };

  const bucketUrl = (query = "") => new URL(`${endpoint}/${encodeURIComponent(cfg.bucket)}${query}`);

  async function call(method: string, url: URL, body?: Uint8Array | null, headers: Record<string, string> = {}) {
    const signed = signS3({
      method,
      url,
      region,
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      headers,
      body: body ?? null
    });
    const res = await fetch(signed.url, {
      method,
      headers: signed.headers,
      ...(body ? { body: body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer } : {})
    });
    return res;
  }

  async function putBytes(key: string, data: Uint8Array, contentType: string): Promise<StoredFileMeta> {
    const res = await call("PUT", objectUrl(key), data, { "content-type": contentType });
    if (!res.ok) throw new Error(`S3 PUT failed with status ${res.status}`);
    return { key, size: data.byteLength, contentType };
  }

  async function putMultipart(key: string, chunks: AsyncIterable<Uint8Array>, contentType: string): Promise<StoredFileMeta> {
    const started = await call("POST", objectUrl(key, "?uploads"), null, { "content-type": contentType });
    if (!started.ok) throw new Error(`S3 multipart start failed with status ${started.status}`);
    const xml = await started.text();
    const uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(xml)?.[1];
    if (!uploadId) throw new Error("S3 multipart start returned no upload id");
    const parts: string[] = [];
    let size = 0;
    let pending = new Uint8Array(0);
    let partNumber = 1;
    const flush = async (final: boolean) => {
      while (pending.byteLength >= PART || (final && pending.byteLength > 0)) {
        const take = Math.min(PART, pending.byteLength);
        const piece = pending.subarray(0, take);
        pending = pending.subarray(take);
        const res = await call(
          "PUT",
          objectUrl(key, `?partNumber=${partNumber}&uploadId=${encodeURIComponent(uploadId)}`),
          piece
        );
        if (!res.ok) throw new Error(`S3 part upload failed with status ${res.status}`);
        const etag = res.headers.get("etag");
        if (!etag) throw new Error("S3 part upload returned no ETag");
        parts.push(`<Part><PartNumber>${partNumber}</PartNumber><ETag>${etag}</ETag></Part>`);
        size += piece.byteLength;
        partNumber += 1;
        if (!final && pending.byteLength < PART) break;
      }
    };
    try {
      for await (const chunk of chunks) {
        const next = new Uint8Array(pending.byteLength + chunk.byteLength);
        next.set(pending);
        next.set(chunk, pending.byteLength);
        pending = next;
        await flush(false);
      }
      await flush(true);
      const complete = new TextEncoder().encode(`<CompleteMultipartUpload>${parts.join("")}</CompleteMultipartUpload>`);
      const done = await call("POST", objectUrl(key, `?uploadId=${encodeURIComponent(uploadId)}`), complete, {
        "content-type": "application/xml"
      });
      if (!done.ok) throw new Error(`S3 multipart finish failed with status ${done.status}`);
      return { key, size, contentType };
    } catch (err) {
      await call("DELETE", objectUrl(key, `?uploadId=${encodeURIComponent(uploadId)}`)).catch(() => undefined);
      throw err;
    }
  }

  return {
    kind: "s3",
    async ensureReady() {
      const head = await call("HEAD", bucketUrl());
      if (head.ok) return;
      const made = await call("PUT", bucketUrl());
      if (!made.ok && made.status !== 409) throw new Error(`S3 bucket create failed with status ${made.status}`);
    },
    async append(key, data, contentType) {
      const previous = await this.get(key);
      const next = previous ? new Uint8Array(previous.data.byteLength + data.byteLength) : data;
      if (previous) {
        next.set(previous.data);
        next.set(data, previous.data.byteLength);
      }
      return putBytes(key, next, contentType);
    },
    async put(key, data, contentType) {
      if (data.byteLength > PART) {
        return putMultipart(
          key,
          (async function* () {
            yield data;
          })(),
          contentType
        );
      }
      return putBytes(key, data, contentType);
    },
    putStream: putMultipart,
    async get(key, range?: ByteRange) {
      const headers: Record<string, string> = {};
      if (range) headers.range = `bytes=${range.start}-${range.end ?? ""}`;
      const res = await call("GET", objectUrl(key), null, headers);
      if (res.status === 404) return null;
      if (!res.ok && res.status !== 206) throw new Error(`S3 GET failed with status ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      const totalHeader = res.headers.get("content-range");
      const totalSize = totalHeader ? Number(totalHeader.split("/")[1]) : Number(res.headers.get("content-length") ?? buf.byteLength);
      return {
        data: buf,
        totalSize: Number.isFinite(totalSize) ? totalSize : buf.byteLength,
        contentType: res.headers.get("content-type") ?? "application/octet-stream"
      };
    },
    async delete(key) {
      const res = await call("DELETE", objectUrl(key));
      if (!res.ok && res.status !== 404) throw new Error(`S3 DELETE failed with status ${res.status}`);
    },
    async signedUrl(key, ttlSeconds = 120) {
      const signed = signS3({
        method: "GET",
        url: objectUrl(key),
        region,
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
        expiresSeconds: Math.min(Math.max(ttlSeconds, 1), 3600)
      });
      return signed.url;
    }
  };
}
