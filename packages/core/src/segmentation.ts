import { codePointLength, sliceByCodePoints } from "./unicode.js";

export interface SpanInput {
  annotatorId: string;
  label: string;
  start: number;
  end: number;
}

export interface SegmentVote {
  annotatorId: string;
  label: string;
}

export type SegmentKind = "empty" | "agree" | "label" | "boundary" | "partial";

export interface TextSegment {
  start: number;
  end: number;
  text: string;
  votes: SegmentVote[];
  kind: SegmentKind;
}

/**
 * Merges all annotator span boundaries (in Unicode code points), slices the text
 * at every boundary, attaches votes, and classifies each segment:
 * - "empty": zero votes
 * - "label": > 1 distinct label among votes
 * - "agree": single label and every participating annotator voted for it
 * - "boundary": single label, partial coverage, adjacent to an agreed segment with the same label
 * - "partial": single label, partial coverage, not adjacent to an agreed segment with the same label
 */
export function segmentSpans(
  text: string,
  spans: readonly SpanInput[],
  annotatorIds?: readonly string[]
): TextSegment[] {
  const len = codePointLength(text);
  const participants = new Set<string>(
    annotatorIds && annotatorIds.length > 0
      ? annotatorIds
      : spans.map((s) => s.annotatorId)
  );
  const participantCount = Math.max(participants.size, 1);

  const boundarySet = new Set<number>([0, len]);
  for (const s of spans) {
    const start = Math.max(0, Math.min(len, s.start));
    const end = Math.max(0, Math.min(len, s.end));
    if (end > start) {
      boundarySet.add(start);
      boundarySet.add(end);
    }
  }

  const boundaries = [...boundarySet].sort((a, b) => a - b);
  const rawSegments: Array<{
    start: number;
    end: number;
    text: string;
    votes: SegmentVote[];
    distinctLabels: string[];
    agreedLabel: string | null;
  }> = [];

  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const start = boundaries[i]!;
    const end = boundaries[i + 1]!;
    if (end <= start) continue;

    const votes: SegmentVote[] = [];
    const seenVoteKey = new Set<string>();
    for (const s of spans) {
      if (s.start <= start && s.end >= end) {
        const key = `${s.annotatorId}::${s.label}`;
        if (!seenVoteKey.has(key)) {
          seenVoteKey.add(key);
          votes.push({ annotatorId: s.annotatorId, label: s.label });
        }
      }
    }

    const distinctLabels = [...new Set(votes.map((v) => v.label))];
    const distinctVoters = new Set(votes.map((v) => v.annotatorId));
    const agreedLabel =
      distinctLabels.length === 1 && distinctVoters.size >= participantCount
        ? (distinctLabels[0] ?? null)
        : null;

    rawSegments.push({
      start,
      end,
      text: sliceByCodePoints(text, start, end),
      votes,
      distinctLabels,
      agreedLabel
    });
  }

  return rawSegments.map((seg, idx) => {
    let kind: SegmentKind;
    if (seg.votes.length === 0) {
      kind = "empty";
    } else if (seg.distinctLabels.length > 1) {
      kind = "label";
    } else if (seg.agreedLabel !== null) {
      kind = "agree";
    } else {
      const onlyLabel = seg.distinctLabels[0]!;
      const prev = rawSegments[idx - 1];
      const next = rawSegments[idx + 1];
      const adjacentAgree =
        (prev && prev.agreedLabel === onlyLabel) ||
        (next && next.agreedLabel === onlyLabel);
      kind = adjacentAgree ? "boundary" : "partial";
    }

    return {
      start: seg.start,
      end: seg.end,
      text: seg.text,
      votes: seg.votes,
      kind
    };
  });
}
