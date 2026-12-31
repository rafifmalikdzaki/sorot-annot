import { useState } from "react";
import { useTranslation } from "react-i18next";
import { deriveItemStatus, isSubmitted } from "@sorot/core";
import { BUILTIN_TEMPLATE_IDS, instantiateTemplate, type BuiltinTemplateId } from "@sorot/template";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";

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
    locale,
    setRoute,
    selectProject,
    createProject,
    tourCompleted
  } = useAppStore();

  const [wizardOpen, setWizardOpen] = useState(projects.length === 0);
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [loadSamples, setLoadSamples] = useState(true);
  const [templateId, setTemplateId] = useState<BuiltinTemplateId>("highlight");
  const [templateLocale, setTemplateLocale] = useState<"id" | "en">(locale);
  const [perItem, setPerItem] = useState(2);
  const [blindMode, setBlindMode] = useState(true);
  const [teammateName, setTeammateName] = useState("");

  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null;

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

  const previewTemplate = instantiateTemplate(templateId, templateLocale);

  const handleFinish = async () => {
    await createProject({
      name,
      description,
      templateId,
      templateLocale,
      perItem,
      blindMode,
      loadSamples,
      teammateName
    });
    setWizardOpen(false);
    setStep(0);
    setRoute(role === "annotator" ? "work" : "data");
  };

  const heroBg =
    role === "annotator"
      ? "var(--sorot-active)"
      : role === "reviewer"
        ? "var(--sorot-label-2)"
        : "var(--sorot-label-1)";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
        <h1 style={{ fontSize: "28px" }}>{t("home:title")}</h1>
        <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
          {projects.length > 0 && (
            <select
              aria-label={t("home:title")}
              value={activeProjectId ?? ""}
              onChange={(e) => void selectProject(e.target.value)}
              className="sorot-input"
              style={{ width: "auto" }}
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <Button variant="primary" onClick={() => setWizardOpen((v) => !v)}>
            {t("home:createProject")}
          </Button>
        </div>
      </div>

      {wizardOpen ? (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: "16px" }}>
          <Card>
            <h2 style={{ fontSize: "20px", marginBottom: "12px" }}>{t("home:wizard.title")}</h2>
            <div style={{ display: "flex", gap: "8px", marginBottom: "16px" }}>
              {([0, 1, 2] as const).map((idx) => (
                <Badge key={idx} bg={step === idx ? "var(--sorot-active)" : "var(--sorot-paper)"}>
                  {idx === 0
                    ? t("home:wizard.stepData")
                    : idx === 1
                      ? t("home:wizard.stepTask")
                      : t("home:wizard.stepTeam")}
                </Badge>
              ))}
            </div>

            {step === 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                <label style={{ fontSize: "14px", fontWeight: 600 }}>
                  {t("home:wizard.projectName")}
                  <input
                    className="sorot-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={previewTemplate.name}
                    style={{ marginTop: "4px" }}
                  />
                </label>
                <label style={{ fontSize: "14px", fontWeight: 600 }}>
                  {t("home:wizard.projectDesc")}
                  <input
                    className="sorot-input"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    style={{ marginTop: "4px" }}
                  />
                </label>
                <label style={{ display: "flex", gap: "8px", alignItems: "center", fontSize: "14px" }}>
                  <input
                    type="checkbox"
                    checked={loadSamples}
                    onChange={(e) => setLoadSamples(e.target.checked)}
                  />
                  {t("home:wizard.sampleCount")}
                </label>
                <p style={{ fontSize: "13px", opacity: 0.8 }}>{t("home:wizard.orImportLater")}</p>
              </div>
            )}

            {step === 1 && (
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                <label style={{ fontSize: "14px", fontWeight: 600 }}>
                  {t("home:wizard.pickTemplate")}
                  <select
                    className="sorot-input"
                    value={templateId}
                    onChange={(e) => setTemplateId(e.target.value as BuiltinTemplateId)}
                    style={{ marginTop: "4px" }}
                  >
                    {BUILTIN_TEMPLATE_IDS.map((id) => (
                      <option key={id} value={id}>
                        {instantiateTemplate(id, templateLocale).name}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={{ fontSize: "14px", fontWeight: 600 }}>
                  {t("home:wizard.templateLocale")}
                  <select
                    className="sorot-input"
                    value={templateLocale}
                    onChange={(e) => setTemplateLocale(e.target.value as "id" | "en")}
                    style={{ marginTop: "4px" }}
                  >
                    <option value="id">{t("common:language")} (ID)</option>
                    <option value="en">{t("common:language")} (EN)</option>
                  </select>
                </label>
                <p style={{ fontSize: "13px", opacity: 0.8 }}>{t("home:wizard.templateLocaleHint")}</p>
              </div>
            )}

            {step === 2 && (
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                <label style={{ fontSize: "14px", fontWeight: 600 }}>
                  {t("home:wizard.perItem")}
                  <input
                    type="number"
                    min={1}
                    max={10}
                    className="sorot-input"
                    value={perItem}
                    onChange={(e) => setPerItem(Math.min(10, Math.max(1, Number(e.target.value) || 2)))}
                    style={{ marginTop: "4px" }}
                  />
                </label>
                <label style={{ display: "flex", gap: "8px", alignItems: "center", fontSize: "14px" }}>
                  <input
                    type="checkbox"
                    checked={blindMode}
                    onChange={(e) => setBlindMode(e.target.checked)}
                  />
                  {t("home:wizard.blindMode")}
                </label>
                <label style={{ fontSize: "14px", fontWeight: 600 }}>
                  {t("home:wizard.teammateName")}
                  <input
                    className="sorot-input"
                    value={teammateName}
                    onChange={(e) => setTeammateName(e.target.value)}
                    style={{ marginTop: "4px" }}
                  />
                </label>
              </div>
            )}

            <div style={{ display: "flex", justifyContent: "space-between", marginTop: "20px" }}>
              <Button
                onClick={() => (step === 0 ? setWizardOpen(false) : setStep((step - 1) as 0 | 1 | 2))}
              >
                {step === 0 ? t("common:cancel") : t("common:back")}
              </Button>
              {step < 2 ? (
                <Button variant="primary" onClick={() => setStep((step + 1) as 0 | 1 | 2)}>
                  {t("common:next")}
                </Button>
              ) : (
                <Button variant="ink" onClick={() => void handleFinish()}>
                  {t("home:wizard.finish")}
                </Button>
              )}
            </div>
          </Card>

          <Card style={{ background: "var(--sorot-paper)" }}>
            <h3 style={{ fontSize: "16px", marginBottom: "8px" }}>{t("home:wizard.livePreview")}</h3>
            <p style={{ fontWeight: 700, fontSize: "18px" }}>{previewTemplate.name}</p>
            <p style={{ fontSize: "14px", marginBottom: "12px" }}>{previewTemplate.description}</p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
              {(previewTemplate.answers[0]?.options ?? []).map((opt, idx) => {
                const label = typeof opt === "string" ? opt : opt.name;
                const color = typeof opt === "string" ? "var(--sorot-active)" : opt.color ?? "var(--sorot-active)";
                return (
                  <Badge key={idx} bg={color}>
                    {label}
                  </Badge>
                );
              })}
            </div>
          </Card>
        </div>
      ) : activeProject ? (
        <>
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
        </>
      ) : null}
    </div>
  );
}
