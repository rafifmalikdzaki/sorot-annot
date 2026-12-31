import { useTranslation } from "react-i18next";
import { deriveItemStatus, isSubmitted } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";

/** Overview of one general project. */
export function HomeScreen() {
  const { t } = useTranslation();
  const {
    role,
    projects,
    activeProjectId,
    items,
    revisions,
    decisions,
    actorId,
    setRoute,
    tourCompleted
  } = useAppStore();

  const activeProject = projects.find((p) => p.id === activeProjectId);

  const mySubmittedItemIds = new Set(
    revisions.filter((r) => r.actorId === actorId && isSubmitted(r)).map((r) => r.itemId)
  );
  const doneCount = items.filter((i) => mySubmittedItemIds.has(i.id)).length;
  const remaining = Math.max(0, items.length - doneCount);

  const statuses = items.map((item) =>
    deriveItemStatus(
      revisions.filter((r) => r.itemId === item.id),
      decisions.filter((d) => d.itemId === item.id)
    )
  );
  const needsReviewCount = statuses.filter((s) => s === "needs_review" || s === "tie_break").length;
  const approvedCount = statuses.filter((s) => s === "approved").length;

  const heroBg =
    role === "annotator"
      ? "var(--sorot-active)"
      : role === "reviewer"
        ? "var(--sorot-label-2)"
        : "var(--sorot-label-1)";

  if (!activeProject) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <h1 style={{ fontSize: "28px" }}>{activeProject.name}</h1>
          <Card className="sorot-on-label" style={{ background: heroBg }}>
            <h2 style={{ fontSize: "24px", marginBottom: "6px" }}>
              {role === "annotator"
                ? t("home:annotatorHeading", { remaining })
                : role === "reviewer"
                  ? t("home:reviewerHeading", { waiting: needsReviewCount })
                  : t("home:organizerHeading", { total: items.length })}
            </h2>
            <p style={{ fontSize: "15px", marginBottom: "16px" }}>
              {role === "annotator"
                ? t("home:annotatorSummary", {
                    project: activeProject.name,
                    done: doneCount,
                    total: items.length
                  })
                : role === "reviewer"
                  ? t("home:reviewerSummary")
                  : t("home:organizerSummary", {
                      approved: approvedCount,
                      needsReview: needsReviewCount
                    })}
            </p>
            <Button
              variant="ink"
              onClick={() =>
                setRoute(role === "annotator" ? "work" : role === "reviewer" ? "review" : "data")
              }
            >
              {role === "annotator"
                ? t("home:annotatorCta")
                : role === "reviewer"
                  ? t("home:reviewerCta")
                  : t("home:organizerCta")}
            </Button>
          </Card>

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
    </div>
  );
}
