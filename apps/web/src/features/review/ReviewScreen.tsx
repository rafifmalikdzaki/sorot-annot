import { useEffect, useState } from "react";
import { useAppStore } from "../../app/store";
import { useTranslation } from "react-i18next";
import { Tabs } from "../../ui/Tabs";
import { ActivityFeed } from "../overview/ActivityFeed";
import { useLiveRefresh, useRows } from "../overview/hooks";
import { openReviewAt, reviewStart, type ReviewTab } from "../overview/reviewStart";
import { DiscussionList } from "../discuss/Discussion";
import { ReviewQueue } from "./ReviewQueue";

export function ReviewScreen() {
  const { t } = useTranslation();
  const loadReviewPage = useAppStore((s) => s.loadReviewPage);
  const loadFeedRows = useAppStore((s) => s.loadFeedRows);
  const overview = useAppStore((s) => s.overview);
  const reviewAfter = useAppStore((s) => s.reviewAfter);
  const reviewNext = useAppStore((s) => s.reviewNext);
  const [tab, setTab] = useState<ReviewTab>(reviewStart.tab);
  useEffect(() => {
    if (tab === "queue") void loadReviewPage(0);
    else void loadFeedRows();
  }, [tab, loadReviewPage, loadFeedRows]);
  useLiveRefresh();
  const waiting = overview?.decision ?? useRows().filter((r) => r.state === "decision").length;
  const open = (next: ReviewTab, itemId: string | null = null) => {
    openReviewAt(next, itemId);
    setTab(next);
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <Tabs
        label={t("review:title")}
        value={tab}
        onChange={(next) => open(next)}
        tabs={[
          { key: "queue" as const, name: waiting > 0 ? `${t("overview:decisionRows")} · ${t("review:waitingBadge")}` : t("overview:decisionRows"), count: waiting },
          { key: "feed" as const, name: t("overview:latest") },
          { key: "discuss" as const, name: t("discuss:tab") }
        ]}
      />
      {tab === "queue" && (
        <>
          <ReviewQueue startId={reviewStart.itemId} />
          <div style={{ display: "flex", gap: "8px" }}>
            <button type="button" className="sorot-btn" disabled={reviewAfter <= 0} onClick={() => void loadReviewPage(Math.max(0, reviewAfter - 50))}>
              {t("common:previous")}
            </button>
            <button type="button" className="sorot-btn" disabled={reviewNext == null} onClick={() => reviewNext != null && void loadReviewPage(reviewNext)}>
              {t("common:next")}
            </button>
          </div>
        </>
      )}
      {tab === "feed" && <ActivityFeed onReview={(id) => open("queue", id)} />}
      {tab === "discuss" && <DiscussionList />}
    </div>
  );
}
