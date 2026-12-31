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
  const loadFullProject = useAppStore((s) => s.loadFullProject);
  useEffect(() => {
    void loadFullProject();
  }, [loadFullProject]);
  useLiveRefresh();
  const waiting = useRows().filter((r) => r.state === "decision").length;
  const [tab, setTab] = useState<ReviewTab>(reviewStart.tab);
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
          { key: "queue" as const, name: t("overview:decisionRows"), count: waiting },
          { key: "feed" as const, name: t("overview:latest") },
          { key: "discuss" as const, name: t("discuss:tab") }
        ]}
      />
      {tab === "queue" && <ReviewQueue startId={reviewStart.itemId} />}
      {tab === "feed" && <ActivityFeed onReview={(id) => open("queue", id)} />}
      {tab === "discuss" && <DiscussionList />}
    </div>
  );
}
