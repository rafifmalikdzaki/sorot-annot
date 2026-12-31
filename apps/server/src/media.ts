import { bodyLimit } from "hono/body-limit";
import type { Context, Hono } from "hono";
import { createId, type Actor, type PolicyAction, type PolicyResource } from "@sorot/core";
import type { FileStorePort } from "./files/port.js";

/** Four megabytes: under the host's request limit, and enough for a photo or a short clip. */
export const MEDIA_LIMIT = 4 * 1024 * 1024;

const FILE = /^[0-9A-HJKMNP-TV-Z]{26}\.[a-z0-9]{2,5}$/;
const PROJECT = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export interface Sniffed {
  kind: "image" | "audio" | "video" | "pdf";
  contentType: string;
  ext: string;
  width?: number;
  height?: number;
}

const ascii = (b: Uint8Array, at: number, text: string) => text.split("").every((ch, i) => b[at + i] === ch.charCodeAt(0));

function pngSize(b: Uint8Array) {
  if (b.length < 24) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

function gifSize(b: Uint8Array) {
  if (b.length < 10) return null;
  return { width: b[6]! | (b[7]! << 8), height: b[8]! | (b[9]! << 8) };
}

function jpegSize(b: Uint8Array) {
  let i = 2;
  while (i + 8 < b.length) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    const len = (b[i + 2]! << 8) | b[i + 3]!;
    // Start of frame, skipping the markers that are not a frame.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (b[i + 5]! << 8) | b[i + 6]!, width: (b[i + 7]! << 8) | b[i + 8]! };
    }
    if (len < 2) return null;
    i += 2 + len;
  }
  return null;
}

function webpSize(b: Uint8Array) {
  if (b.length < 30) return null;
  if (ascii(b, 12, "VP8X")) return { width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) };
  if (ascii(b, 12, "VP8 ") && b.length >= 30) return { width: (b[26]! | (b[27]! << 8)) & 0x3fff, height: (b[28]! | (b[29]! << 8)) & 0x3fff };
  if (ascii(b, 12, "VP8L") && b.length >= 25) {
    const bits = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  return null;
}

/** Reads the type from the bytes. A name or a header from the browser is not trusted. SVG and HTML are refused. */
export function sniffMedia(bytes: Uint8Array): Sniffed | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0x89 && ascii(bytes, 1, "PNG")) {
    const size = pngSize(bytes);
    return size && size.width > 0 && size.height > 0 ? { kind: "image", contentType: "image/png", ext: "png", ...size } : null;
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const size = jpegSize(bytes);
    return size && size.width > 0 && size.height > 0 ? { kind: "image", contentType: "image/jpeg", ext: "jpg", ...size } : null;
  }
  if (ascii(bytes, 0, "GIF8")) {
    const size = gifSize(bytes);
    return size && size.width > 0 && size.height > 0 ? { kind: "image", contentType: "image/gif", ext: "gif", ...size } : null;
  }
  if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WEBP")) {
    const size = webpSize(bytes);
    return size && size.width > 0 && size.height > 0 ? { kind: "image", contentType: "image/webp", ext: "webp", ...size } : null;
  }
  if (ascii(bytes, 0, "RIFF") && ascii(bytes, 8, "WAVE")) return { kind: "audio", contentType: "audio/wav", ext: "wav" };
  if (ascii(bytes, 0, "OggS")) return { kind: "audio", contentType: "audio/ogg", ext: "ogg" };
  if (ascii(bytes, 0, "ID3") || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0)) return { kind: "audio", contentType: "audio/mpeg", ext: "mp3" };
  if (ascii(bytes, 0, "%PDF")) return { kind: "pdf", contentType: "application/pdf", ext: "pdf" };
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { kind: "video", contentType: "video/webm", ext: "webm" };
  }
  if (ascii(bytes, 4, "ftyp")) {
    const brand = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
    if (brand.startsWith("M4A") || brand === "M4B ") return { kind: "audio", contentType: "audio/mp4", ext: "m4a" };
    return { kind: "video", contentType: "video/mp4", ext: "mp4" };
  }
  return null;
}

function safeName(raw: string | undefined, ext: string): string {
  const base = (raw ?? "file").split(/[/\\]/).pop() ?? "file";
  const cleaned = base.replace(/[^\w.\- ()[\]]+/g, "_").replace(/^\.+/, "").slice(0, 80);
  const stem = cleaned.replace(/\.[^.]+$/, "") || "file";
  return `${stem}.${ext}`;
}

export function mediaKey(projectId: string, file: string): string {
  return `p_${projectId}_${file}`;
}

type Guard = (
  c: Context,
  action: PolicyAction,
  resource: PolicyResource
) => Promise<{ ok: true; actor: Actor | null } | { ok: false; response: Response }>;

export function registerMediaRoutes(
  app: Hono,
  opts: {
    files?: FileStorePort;
    guard: Guard;
    signedIn: (c: Context) => Promise<{ ok: true; actor: Actor | null } | { ok: false; response: Response }>;
  }
) {
  const limit = bodyLimit({ maxSize: MEDIA_LIMIT, onError: (c) => c.json({ error: "too_large" }, 413) });

  app.post("/api/projects/:id/media", limit, async (c) => {
    const projectId = c.req.param("id");
    if (!PROJECT.test(projectId)) return c.json({ error: "not_found" }, 404);
    const guard = await opts.guard(c, "item.upload", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    if (!opts.files) return c.json({ error: "files_not_configured" }, 503);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > MEDIA_LIMIT) return c.json({ error: "too_large" }, 413);
    const sniffed = sniffMedia(bytes);
    if (!sniffed) return c.json({ error: "unsupported_media" }, 415);
    const file = `${createId()}.${sniffed.ext}`;
    await opts.files.put(mediaKey(projectId, file), bytes, sniffed.contentType);
    const name = safeName(c.req.header("x-file-name") ? decodeURIComponent(c.req.header("x-file-name")!) : undefined, sniffed.ext);
    return c.json({
      url: `/api/projects/${projectId}/media/${file}`,
      fileName: name,
      kind: sniffed.kind,
      contentType: sniffed.contentType,
      bytes: bytes.byteLength,
      ...(sniffed.width ? { width: sniffed.width, height: sniffed.height } : {})
    });
  });

  app.get("/api/projects/:id/media/:file", async (c) => {
    const projectId = c.req.param("id");
    const file = c.req.param("file");
    const authRes = await opts.signedIn(c);
    if (!authRes.ok) return authRes.response;
    if (!PROJECT.test(projectId) || !FILE.test(file)) return c.json({ error: "not_found" }, 404);
    if (!opts.files) return c.json({ error: "files_not_configured" }, 503);
    if (authRes.actor && authRes.actor.role !== "admin" && !authRes.actor.projectIds.includes(projectId)) {
      return c.json({ error: "not_found" }, 404);
    }
    const rangeHdr = c.req.header("range");
    let range: { start: number; end?: number } | undefined;
    if (rangeHdr) {
      const m = /bytes=(\d+)-(\d*)/.exec(rangeHdr);
      if (m) range = { start: Number(m[1]), ...(m[2] ? { end: Number(m[2]) } : {}) };
    }
    const found = await opts.files.get(mediaKey(projectId, file), range);
    if (!found) return c.json({ error: "not_found" }, 404);
    const buf = found.data.buffer.slice(found.data.byteOffset, found.data.byteOffset + found.data.byteLength) as ArrayBuffer;
    const headers: Record<string, string> = {
      "content-type": found.contentType,
      "accept-ranges": "bytes",
      "cache-control": "private, max-age=3600",
      "x-content-type-options": "nosniff",
      // A PDF or a page must not run as part of the app.
      "content-disposition": found.contentType === "application/pdf" ? "inline" : "inline",
      "content-security-policy": "default-src 'none'; sandbox"
    };
    if (range) {
      const endByte = range.start + found.data.byteLength - 1;
      return new Response(buf, {
        status: 206,
        headers: { ...headers, "content-range": `bytes ${range.start}-${endByte}/${found.totalSize}` }
      });
    }
    return new Response(buf, { status: 200, headers });
  });
}
