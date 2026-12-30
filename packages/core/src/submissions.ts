import type { AnnotationRevision } from "./domain.js";

/** Undo steps saved by older versions carry a submission time, but were never submitted. */
export function isSubmitted(rev: AnnotationRevision): boolean {
  return rev.submittedAt !== null && rev.kind !== "undo";
}

/** Each person's newest submitted answer; a later draft does not replace it. Ordered by person. */
export function latestSubmitted(revisions: readonly AnnotationRevision[]): AnnotationRevision[] {
  const byActor = new Map<string, AnnotationRevision>();
  for (const rev of revisions) {
    if (!isSubmitted(rev)) continue;
    const current = byActor.get(rev.actorId);
    if (!current || rev.createdAt >= current.createdAt) byActor.set(rev.actorId, rev);
  }
  return [...byActor.values()].sort((a, b) => (a.actorId < b.actorId ? -1 : 1));
}

/** The two people who share the most items, so two-person scores always compare the same two. */
export function busiestPair(actorsPerItem: readonly (readonly string[])[]): [string, string] | null {
  const counts = new Map<string, { pair: [string, string]; n: number }>();
  for (const actors of actorsPerItem) {
    const sorted = [...new Set(actors)].sort();
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        const pair: [string, string] = [sorted[i]!, sorted[j]!];
        const key = JSON.stringify(pair);
        const entry = counts.get(key) ?? { pair, n: 0 };
        entry.n += 1;
        counts.set(key, entry);
      }
    }
  }
  let best: { pair: [string, string]; n: number } | null = null;
  for (const entry of counts.values()) if (!best || entry.n > best.n) best = entry;
  return best?.pair ?? null;
}
