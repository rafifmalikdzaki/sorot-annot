export interface StoredFileMeta {
  key: string;
  size: number;
  contentType: string;
}

export interface ByteRange {
  start: number;
  end?: number;
}

export interface FileStorePort {
  readonly kind: "disk" | "s3";
  put(key: string, data: Uint8Array, contentType: string): Promise<StoredFileMeta>;
  /** Writes a large object. S3 stores send it in parts so the whole file is never one request body. */
  putStream?(key: string, chunks: AsyncIterable<Uint8Array>, contentType: string): Promise<StoredFileMeta>;
  /** Adds bytes to an existing object. Disk stores append; S3 stores write a numbered part. */
  append?(key: string, data: Uint8Array, contentType: string): Promise<StoredFileMeta>;
  get(key: string, range?: ByteRange): Promise<{
    data: Uint8Array;
    totalSize: number;
    contentType: string;
  } | null>;
  delete(key: string): Promise<void>;
  signedUrl(key: string, ttlSeconds?: number): Promise<string | null>;
  /** Creates the bucket when the store can do that. Disk stores ignore this. */
  ensureReady?(): Promise<void>;
}
