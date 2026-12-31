import { createId, type Item } from "@sorot/core";

export interface UploadedMedia {
  url: string;
  fileName: string;
  kind: "image" | "audio" | "video" | "pdf";
  width?: number;
  height?: number;
}

const LIMIT = 4 * 1024 * 1024;

function makeHash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv:${(h >>> 0).toString(16)}`;
}

function kindOf(file: File): UploadedMedia["kind"] | null {
  if (file.type.startsWith("image/") && file.type !== "image/svg+xml") return "image";
  if (file.type.startsWith("audio/")) return "audio";
  if (file.type.startsWith("video/")) return "video";
  if (file.type === "application/pdf") return "pdf";
  return null;
}

async function measure(file: File, kind: UploadedMedia["kind"]): Promise<{ width?: number; height?: number }> {
  if (kind !== "image") return {};
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Browser-only mode keeps the file on this device. Online, the server checks the bytes and stores them. */
export async function uploadMedia(file: File, projectId: string, online: boolean): Promise<UploadedMedia> {
  if (file.size > LIMIT) throw new Error("too_large");
  if (!online) {
    const kind = kindOf(file);
    if (!kind) throw new Error("unsupported_media");
    const url = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("unsupported_media"));
      reader.readAsDataURL(file);
    });
    return { url, fileName: file.name, kind, ...(await measure(file, kind)) };
  }
  const res = await fetch(`/api/projects/${projectId}/media`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/octet-stream", "x-file-name": encodeURIComponent(file.name) },
    body: file
  });
  const body = (await res.json().catch(() => ({}))) as UploadedMedia & { error?: string };
  if (!res.ok) throw new Error(body.error ?? "unsupported_media");
  return body;
}

export function itemFromMedia(projectId: string, media: UploadedMedia): Item {
  const field = media.kind === "image" ? "image" : media.kind === "audio" ? "audio" : media.kind === "video" ? "video" : "pdf";
  return {
    id: createId(),
    projectId,
    externalId: media.fileName,
    content: {
      [field]: media.url,
      fileName: media.fileName,
      ...(media.width ? { width: media.width, height: media.height } : {})
    },
    hash: makeHash(`${media.fileName}:${media.url.length}`),
    batch: "upload",
    group: null,
    page: null,
    sourceRef: null,
    datasetTags: {},
    inAgreementSet: true,
    createdAt: new Date().toISOString()
  };
}
