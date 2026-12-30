export type ReviewTab = "feed" | "queue" | "discuss";

/** Which section Review opens with next, and the row to show there. Set by whoever links to it. */
export const reviewStart: { tab: ReviewTab; itemId: string | null } = { tab: "queue", itemId: null };

export function openReviewAt(tab: ReviewTab, itemId: string | null = null) {
  reviewStart.tab = tab;
  reviewStart.itemId = itemId;
}
