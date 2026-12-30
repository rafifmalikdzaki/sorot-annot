export interface SourceCapabilities {
  readonly supportsRangeRead: boolean;
  readonly supportsSearch: boolean;
  readonly supportsAssets: boolean;
  readonly offline: boolean;
}

export interface SourceDescriptor {
  readonly kind: "local_file" | "huggingface" | "url_s3" | "google_drive" | "server_folder";
  readonly ref: string;
  readonly revision: string;
  readonly columns: string[];
  readonly rowCount: number | null;
  readonly license: string | null;
  readonly splits?: string[];
  readonly fallbackReasons?: string[];
  readonly cliHint?: string;
}

export interface DatasetSource {
  readonly capabilities: SourceCapabilities;
  describe(): Promise<SourceDescriptor>;
  rows(
    offset: number,
    count: number,
    columns?: readonly string[]
  ): Promise<Record<string, unknown>[]>;
  asset(ref: string): Promise<string | Blob>;
}

export type SamplingStrategy = "head" | "random" | "stratified";

export function sampleRows<T extends Record<string, unknown>>(
  allRows: readonly T[],
  count: number,
  strategy: SamplingStrategy,
  seed: number,
  labelColumn?: string
): T[] {
  if (allRows.length <= count) return [...allRows];
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  if (strategy === "head") {
    return allRows.slice(0, count);
  }

  if (strategy === "stratified" && labelColumn) {
    const groups = new Map<string, T[]>();
    for (const row of allRows) {
      const k = String(row[labelColumn] ?? "__null__");
      const arr = groups.get(k) ?? [];
      arr.push(row);
      groups.set(k, arr);
    }
    const perGroup = Math.max(1, Math.floor(count / Math.max(groups.size, 1)));
    const picked: T[] = [];
    for (const arr of groups.values()) {
      const copy = [...arr];
      for (let i = copy.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rand() * (i + 1));
        [copy[i], copy[j]] = [copy[j]!, copy[i]!];
      }
      picked.push(...copy.slice(0, perGroup));
    }
    return picked.slice(0, count);
  }

  const copy = [...allRows];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy.slice(0, count);
}
