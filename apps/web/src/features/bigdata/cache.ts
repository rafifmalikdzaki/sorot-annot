export interface CacheEntryMeta {
  key: string;
  sizeBytes: number;
  lastAccessMs: number;
  pinnedUnsent: boolean;
}

/**
 * Pure LRU eviction planner respecting:
 * - max 500 MB OR 20% of storage quota (whichever is smaller)
 * - NEVER evicts entries flagged `pinnedUnsent` (unsent offline items)
 */
export function computeEvictions(
  entries: readonly CacheEntryMeta[],
  quotaBytes: number,
  incomingBytes: number
): string[] {
  const capBytes = Math.min(500 * 1024 * 1024, Math.floor(quotaBytes * 0.2));
  let total = entries.reduce((sum, e) => sum + e.sizeBytes, 0) + incomingBytes;
  if (total <= capBytes) return [];

  const evictable = entries
    .filter((e) => !e.pinnedUnsent)
    .sort((a, b) => a.lastAccessMs - b.lastAccessMs);

  const evicted: string[] = [];
  for (const e of evictable) {
    if (total <= capBytes) break;
    evicted.push(e.key);
    total -= e.sizeBytes;
  }
  return evicted;
}

/** Preloads the next `lookahead` (default 5) items behind the active cursor. */
export function nextLookaheadIds(
  queueIds: readonly string[],
  currentIndex: number,
  lookahead = 5
): string[] {
  if (currentIndex < 0) return [];
  return queueIds.slice(currentIndex + 1, currentIndex + 1 + lookahead);
}
