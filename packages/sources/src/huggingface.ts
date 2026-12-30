import { parquetMetadataAsync, parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import type { DatasetSource, SourceDescriptor } from "./types.js";

export interface HuggingFaceSourceOptions {
  dataset: string;
  config?: string;
  split?: string;
  revision?: string;
  /** Optional in-memory Hugging Face token for private/gated datasets (never persisted or logged). */
  token?: string;
  fetchImpl?: typeof fetch;
  proxyBaseUrl?: string;
  onRateLimit?: (waitSeconds: number) => void;
  maxRetries?: number;
}

export interface RateLimitInfo {
  waitSeconds: number;
}

export function parseRateLimitHeader(headers: Headers): number | null {
  const retryAfter = headers.get("retry-after");
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs >= 0) return secs;
  }
  const rateLimit = headers.get("ratelimit");
  if (rateLimit) {
    const m = /(?:^|[\s;,])t=(\d+)/i.exec(rateLimit);
    if (m) return Number(m[1]);
  }
  return null;
}

function buildSorotPackCommand(dataset: string, split: string): string {
  return `python tools/sorot-pack/pack.py --hf ${dataset} --split ${split} --out sample.parquet`;
}

async function fetchWithRateLimit(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit | undefined,
  onRateLimit?: (secs: number) => void,
  maxRetries = 2
): Promise<Response> {
  let attempt = 0;
  while (true) {
    const res = await fetchImpl(url, init);
    if (res.status !== 429 || attempt >= maxRetries) {
      return res;
    }
    const waitSeconds = parseRateLimitHeader(res.headers) ?? Math.min(2 ** attempt, 8);
    onRateLimit?.(waitSeconds);
    await new Promise((resolve) => setTimeout(resolve, Math.min(waitSeconds * 1000, 50)));
    attempt += 1;
  }
}

function createHttpRangeFile(
  url: string,
  fetchImpl: typeof fetch,
  size: number,
  authHeaders?: Record<string, string>
) {
  return {
    byteLength: size,
    async slice(start: number, end?: number): Promise<ArrayBuffer> {
      const rangeEnd = end !== undefined ? end - 1 : size - 1;
      const res = await fetchImpl(url, {
        headers: { ...authHeaders, Range: `bytes=${start}-${rangeEnd}` }
      });
      if (!res.ok && res.status !== 206) {
        throw new Error(`HTTP Range request failed with status ${res.status}`);
      }
      return res.arrayBuffer();
    }
  };
}

export function createHuggingFaceSource(options: HuggingFaceSourceOptions): DatasetSource {
  const fetchImpl = options.fetchImpl ?? fetch;
  let config = options.config ?? "default";
  let split = options.split ?? "train";
  const base = "https://datasets-server.huggingface.co";
  const encoded = encodeURIComponent(options.dataset);
  const authHeaders: Record<string, string> | undefined = options.token
    ? { Authorization: `Bearer ${options.token}` }
    : undefined;
  let lockedRevision = options.revision ?? "main";
  let discoveredSplits: string[] = [split];
  let splitsChecked = false;
  const failureReasons: string[] = [];

  async function discoverDefaultConfigAndSplit(): Promise<boolean> {
    if (splitsChecked) return false;
    splitsChecked = true;
    try {
      const res = await fetchWithRateLimit(
        fetchImpl,
        `${base}/splits?dataset=${encoded}`,
        authHeaders ? { headers: authHeaders } : undefined,
        options.onRateLimit,
        options.maxRetries
      );
      if (!res.ok) return false;
      const body = (await res.json()) as {
        splits?: Array<{ config: string; split: string }>;
      };
      const list = body.splits ?? [];
      if (list.length === 0) return false;
      discoveredSplits = [...new Set(list.map((s) => s.split))];
      // Prefer exact config if present; otherwise pick the dataset's advertised default (first config)
      const exact = list.find((s) => s.config === config && s.split === split);
      if (!exact) {
        const matchSplit = list.find((s) => s.split === split) ?? list[0]!;
        config = matchSplit.config;
        split = matchSplit.split;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  async function tryRowsEndpoint(offset: number, count: number): Promise<{
    rows: Record<string, unknown>[];
    total: number | null;
  }> {
    const safeLen = Math.min(Math.max(1, count), 100);
    const makeUrl = () =>
      `${base}/rows?dataset=${encoded}&config=${encodeURIComponent(config)}&split=${encodeURIComponent(split)}&offset=${offset}&length=${safeLen}`;
    let res = await fetchWithRateLimit(
      fetchImpl,
      makeUrl(),
      authHeaders ? { headers: authHeaders } : undefined,
      options.onRateLimit,
      options.maxRetries
    );
    if (res.status === 404 && (await discoverDefaultConfigAndSplit())) {
      res = await fetchWithRateLimit(
        fetchImpl,
        makeUrl(),
        authHeaders ? { headers: authHeaders } : undefined,
        options.onRateLimit,
        options.maxRetries
      );
    }
    if (!res.ok) {
      throw new Error(`datasets-server /rows returned ${res.status}`);
    }
    const body = (await res.json()) as {
      rows?: Array<{ row: Record<string, unknown> }>;
      num_rows_total?: number;
    };
    const rows = (body.rows ?? []).map((entry) => entry.row);
    return { rows, total: body.num_rows_total ?? null };
  }

  async function tryParquetRange(offset: number, count: number, columns?: readonly string[]): Promise<{
    rows: Record<string, unknown>[];
    total: number;
  }> {
    const listUrl = `${base}/parquet?dataset=${encoded}&config=${encodeURIComponent(config)}&split=${encodeURIComponent(split)}`;
    const listRes = await fetchWithRateLimit(
      fetchImpl,
      listUrl,
      authHeaders ? { headers: authHeaders } : undefined,
      options.onRateLimit,
      options.maxRetries
    );
    if (!listRes.ok) {
      throw new Error(`datasets-server /parquet returned ${listRes.status}`);
    }
    const listBody = (await listRes.json()) as {
      parquet_files?: Array<{ url: string; size?: number; split?: string }>;
    };
    const first = listBody.parquet_files?.[0];
    if (!first?.url) {
      throw new Error("No Parquet file advertised for dataset");
    }
    let size = first.size;
    if (!size) {
      const head = await fetchImpl(first.url, {
        method: "HEAD",
        ...(authHeaders ? { headers: authHeaders } : {})
      });
      const cl = head.headers.get("content-length");
      if (!cl) throw new Error("Parquet server did not expose Content-Length for Range read");
      size = Number(cl);
    }
    const rangeFile = createHttpRangeFile(first.url, fetchImpl, size, authHeaders);
    const meta = await parquetMetadataAsync(rangeFile);
    const objects = await parquetReadObjects({
      file: rangeFile,
      metadata: meta,
      compressors,
      rowStart: offset,
      rowEnd: offset + count,
      ...(columns && columns.length > 0 ? { columns: [...columns] } : {})
    });
    return {
      rows: objects as Record<string, unknown>[],
      total: Number(meta.num_rows)
    };
  }

  async function tryProxy(offset: number, count: number): Promise<Record<string, unknown>[]> {
    if (!options.proxyBaseUrl) {
      throw new Error("No Sorot server proxy configured");
    }
    const url = `${options.proxyBaseUrl}/api/sources/hf/rows?dataset=${encoded}&config=${encodeURIComponent(config)}&split=${encodeURIComponent(split)}&offset=${offset}&length=${count}`;
    const res = await fetchWithRateLimit(fetchImpl, url, undefined, options.onRateLimit, options.maxRetries);
    if (!res.ok) {
      throw new Error(`Sorot proxy returned ${res.status}`);
    }
    const body = (await res.json()) as { rows?: Record<string, unknown>[] };
    return body.rows ?? [];
  }

  async function fetchLicenseAndRevision(): Promise<string | null> {
    try {
      const res = await fetchImpl(
        `https://huggingface.co/api/datasets/${options.dataset}`,
        authHeaders ? { headers: authHeaders } : undefined
      );
      if (!res.ok) return null;
      const meta = (await res.json()) as {
        sha?: string;
        cardData?: { license?: string | string[] };
      };
      if (meta.sha && !options.revision) {
        lockedRevision = meta.sha;
      }
      const lic = meta.cardData?.license;
      if (Array.isArray(lic)) return lic.join(", ");
      return lic ?? null;
    } catch {
      return null;
    }
  }

  return {
    capabilities: {
      supportsRangeRead: true,
      supportsSearch: true,
      supportsAssets: true,
      offline: false
    },

    async describe(): Promise<SourceDescriptor> {
      failureReasons.length = 0;
      const license = await fetchLicenseAndRevision();
      let columns: string[] = [];
      let rowCount: number | null = null;

      try {
        const res = await tryRowsEndpoint(0, 1);
        columns = res.rows[0] ? Object.keys(res.rows[0]) : [];
        rowCount = res.total;
      } catch (err) {
        failureReasons.push(`/rows: ${err instanceof Error ? err.message : String(err)}`);
        try {
          const res = await tryParquetRange(0, 1);
          columns = res.rows[0] ? Object.keys(res.rows[0]) : [];
          rowCount = res.total;
        } catch (err2) {
          failureReasons.push(`parquet-range: ${err2 instanceof Error ? err2.message : String(err2)}`);
          try {
            const proxied = await tryProxy(0, 1);
            columns = proxied[0] ? Object.keys(proxied[0]) : [];
          } catch (err3) {
            failureReasons.push(`proxy: ${err3 instanceof Error ? err3.message : String(err3)}`);
          }
        }
      }

      return {
        kind: "huggingface",
        ref: options.dataset,
        revision: lockedRevision,
        columns,
        rowCount,
        license,
        splits: [...discoveredSplits],
        fallbackReasons: [...failureReasons],
        cliHint: buildSorotPackCommand(options.dataset, split)
      };
    },

    async rows(offset, count, columns) {
      try {
        const res = await tryRowsEndpoint(offset, count);
        if (!columns || columns.length === 0) return res.rows;
        return res.rows.map((r) => {
          const out: Record<string, unknown> = {};
          for (const c of columns) if (c in r) out[c] = r[c];
          return out;
        });
      } catch (err) {
        failureReasons.push(`/rows: ${err instanceof Error ? err.message : String(err)}`);
        try {
          const res = await tryParquetRange(offset, count, columns);
          return res.rows;
        } catch (err2) {
          failureReasons.push(`parquet-range: ${err2 instanceof Error ? err2.message : String(err2)}`);
          try {
            return await tryProxy(offset, count);
          } catch (err3) {
            failureReasons.push(`proxy: ${err3 instanceof Error ? err3.message : String(err3)}`);
            throw new Error(
              `All Hugging Face access paths failed (${failureReasons.join("; ")}). Try: ${buildSorotPackCommand(options.dataset, split)}`
            );
          }
        }
      }
    },

    async asset(ref) {
      // Refresh expired URL once on 403/404 if fetched directly
      const first = await fetchImpl(ref);
      if (first.ok) return ref;
      const refreshed = await tryRowsEndpoint(0, 1);
      const firstRow = refreshed.rows[0];
      if (firstRow && typeof firstRow.image === "object" && firstRow.image && "src" in firstRow.image) {
        return String((firstRow.image as { src: unknown }).src);
      }
      return ref;
    }
  };
}
