export type ReviewTab = "feed" | "queue" | "map" | "ink" | "discuss";

/** Which section Review opens with next, and the row to show there. Set by whoever links to it. */
export const reviewStart: { tab: ReviewTab; rowId: string | null } = { tab: "feed", rowId: null };

export function openReviewAt(tab: ReviewTab, rowId: string | null = null) {
  reviewStart.tab = tab;
  reviewStart.rowId = rowId;
}
