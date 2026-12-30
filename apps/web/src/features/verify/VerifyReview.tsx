import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../app/store";
import { Tabs } from "../../ui/Tabs";
import type { Summary, ThreadList } from "./api";
import { openReviewAt, reviewStart, type ReviewTab } from "./reviewTab";
import { VerifyDiscussion } from "./Discussion";
import { VerifyDecisions } from "./VerifyDecisions";
import { VerifyFeed } from "./VerifyFeed";
import { VerifyInk } from "./VerifyInk";
import { VerifyMap } from "./VerifyMap";
import { useLoaded } from "./useLoaded";

export function VerifyReview() {
  const { t } = useTranslation();
  const role = useAppStore((s) => s.role);
  const [tab, setTab] = useState<ReviewTab>(reviewStart.tab);
  const { data } = useLoaded<Summary>("/summary", 20_000);
  const { data: talk } = useLoaded<ThreadList>("/threads?show=open", 20_000);
  const discuss = { key: "discuss" as const, name: t("discuss:tab"), count: talk?.open ?? 0 };
  const open = (next: ReviewTab, rowId: string | null = null) => {
    openReviewAt(next, rowId);
    setTab(next);
  };
  if (role !== "admin" && role !== "organizer") {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
        <Tabs
          label={t("nav:review")}
          value={tab === "discuss" ? tab : "queue"}
          onChange={(next) => open(next)}
          tabs={[{ key: "queue" as const, name: t("verify:decisionsTitle") }, discuss]}
        />
        {tab === "discuss" ? <VerifyDiscussion /> : <VerifyDecisions />}
      </div>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <Tabs
        label={t("nav:review")}
        value={tab}
        onChange={(next) => open(next)}
        tabs={[
          { key: "feed", name: t("verify:feedTitle") },
          { key: "queue", name: t("verify:decisionsTitle"), count: data?.decision ?? 0 },
          discuss,
          { key: "ink", name: t("verify:inkTab") },
          { key: "map", name: t("verify:mapTab") }
        ]}
      />
      {tab === "feed" && <VerifyFeed />}
      {tab === "queue" && <VerifyDecisions />}
      {tab === "discuss" && <VerifyDiscussion />}
      {tab === "ink" && <VerifyInk startId={reviewStart.rowId} />}
      {tab === "map" && <VerifyMap onInk={(id) => open("ink", id)} />}
    </div>
  );
}
