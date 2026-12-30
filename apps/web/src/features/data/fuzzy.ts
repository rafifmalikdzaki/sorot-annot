/**
 * Fuzzy search: exact match first, then Levenshtein edit tolerance:
 * - words < 4 chars: exact only
 * - words 4..7 chars: 1 typo allowed
 * - words >= 8 chars: 2 typos allowed
 */
export function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const temp = dp[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n]!;
}

export function fuzzyScore(query: string, text: string): number | null {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const hay = text.toLowerCase();
  if (hay.includes(q)) return 0;

  if (q.length < 4) return null;
  const maxDist = q.length >= 8 ? 2 : 1;
  const words = hay.split(/[\s,.;:!?()[\]{}"']+/).filter(Boolean);
  let best = Infinity;
  for (const w of words) {
    if (Math.abs(w.length - q.length) > maxDist) continue;
    const d = editDistance(q, w);
    if (d <= maxDist && d < best) best = d;
  }
  return best === Infinity ? null : best;
}

export function filterItemsFuzzy<T>(
  items: readonly T[],
  query: string,
  textOf: (item: T) => string
): T[] {
  if (!query.trim()) return [...items];
  const ranked: Array<{ item: T; score: number }> = [];
  for (const item of items) {
    const score = fuzzyScore(query, textOf(item));
    if (score !== null) ranked.push({ item, score });
  }
  ranked.sort((a, b) => a.score - b.score);
  return ranked.map((r) => r.item);
}
