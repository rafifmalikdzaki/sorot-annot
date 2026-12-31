import { useTranslation } from "react-i18next";
import { isSubmitted } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";
import { DiscussionList } from "../discuss/Discussion";
import { Dashboard } from "../overview/Dashboard";
import { useRows } from "../overview/hooks";

/** Overview of one general project. */
export function HomeScreen() {
  const { t } = useTranslation();
  const { role, projects, activeProjectId, items, revisions, actorId, setRoute, tourCompleted, itemTotal, overview, submittedItemIds, claimNextBatch } = useAppStore();

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;
  const mySubmittedItemIds = new Set([
    ...submittedItemIds,
    ...revisions.filter((r) => r.actorId === actorId && isSubmitted(r)).map((r) => r.itemId)
  ]);
  const doneCount = mySubmittedItemIds.size;
  const remaining = Math.max(0, items.length - items.filter((i) => mySubmittedItemIds.has(i.id)).length);
  const rows = useRows();
  const needsReviewCount = overview?.decision ?? rows.filter((r) => r.state === "decision").length;
  const manages = role === "admin" || role === "organizer";

  if (!activeProject) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <h1 style={{ fontSize: "28px" }}>{activeProject.name}</h1>
      {manages ? (
        <Dashboard />
      ) : (
        <Card style={{ background: role === "annotator" ? "var(--sorot-active)" : "var(--sorot-label-2)" }}>
          <h2 style={{ fontSize: "24px", marginBottom: "6px" }}>
            {role === "annotator" ? t("home:annotatorHeading", { remaining }) : t("home:reviewerHeading", { waiting: needsReviewCount })}
          </h2>
          <p style={{ fontSize: "15px", marginBottom: "16px" }}>
            {role === "annotator"
              ? t("home:annotatorSummary", { project: activeProject.name, done: doneCount, total: items.length })
              : t("home:reviewerSummary")}
          </p>
          <Button variant="ink" onClick={() => setRoute(role === "annotator" ? "work" : "review")}>
            {t(role === "annotator" ? "home:annotatorCta" : "home:reviewerCta")}
          </Button>
          {role === "annotator" && items.length === 0 && (
            <Button onClick={() => void claimNextBatch()}>{t("home:nextTwenty")}</Button>
          )}
        </Card>
      )}

      <Card>
        <h3 style={{ fontSize: "18px", marginBottom: "12px" }}>{t("home:needsLook")}</h3>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {!tourCompleted && (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
              <div>
                <strong>{t("home:items.tour")}</strong>
                <div style={{ fontSize: "13px" }}>{t("home:items.tourDesc")}</div>
              </div>
              <Button variant="primary" onClick={() => setRoute("tour")}>
                {t("home:items.start")}
              </Button>
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px" }}>
            <div>
              <strong>{t("home:items.practice")}</strong>
              <div style={{ fontSize: "13px" }}>{t("home:items.practiceDesc")}</div>
            </div>
            <Button onClick={() => setRoute("practice")}>{t("home:items.start")}</Button>
          </div>
        </div>
      </Card>
      {role === "annotator" && <DiscussionList mine />}
    </div>
  );
}
