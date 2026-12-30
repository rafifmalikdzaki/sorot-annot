export interface StoredFileMeta {
  key: string;
  size: number;
  contentType: string;
}

export interface FileStorePort {
  readonly kind: "disk" | "s3";
  put(key: string, data: Uint8Array, contentType: string): Promise<StoredFileMeta>;
  get(key: string, range?: { start: number; end?: number }): Promise<{
    data: Uint8Array;
    totalSize: number;
    contentType: string;
  } | null>;
  delete(key: string): Promise<void>;
  signedUrl(key: string, ttlSeconds?: number): Promise<string | null>;
}
