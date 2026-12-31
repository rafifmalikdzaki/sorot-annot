import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Label, SampleField } from "@sorot/core";
import { validateTemplate } from "@sorot/template";
import { useAppStore, useIsVerifyProject } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { areColorsTooCloseInDeutan, contrastRatio } from "./color";
import { Connections, ProjectDetails } from "./ProjectPanels";
import { SignOffSettings } from "../verify/VerifyOverview";
import { Tabs } from "../../ui/Tabs";

/** Project setup: labels, guideline, and the rest of how a batch is checked. */
export function SetupScreen() {
  const { t } = useTranslation();
  const {
    activeProjectId,
    labelSets,
    guidelines,
    revisions,
    templates,
    saveNewLabelSet,
    saveNewGuideline,
    saveTemplate,
    store
  } = useAppStore();
  const [stale, setStale] = useState(false);
  const isVerify = useIsVerifyProject();
  const [tab, setTab] = useState<"labels" | "signoff" | "guideline" | "tags" | "template" | "project" | "connections">("labels");
  const activeLabelSet = labelSets[labelSets.length - 1];
  const activeGuideline = guidelines[guidelines.length - 1];
  const activeTemplate = activeProjectId ? templates[activeProjectId] : undefined;

  const [draftLabels, setDraftLabels] = useState<Label[]>(activeLabelSet?.labels ?? []);
  const [draftFields, setDraftFields] = useState<SampleField[]>(activeLabelSet?.sampleFields ?? []);
  const [guidelineText, setGuidelineText] = useState(activeGuideline?.markdown ?? "");
  const [tplJson, setTplJson] = useState(() => (activeTemplate ? JSON.stringify(activeTemplate, null, 2) : ""));
  const [tplMsg, setTplMsg] = useState<string | null>(null);

  const usedLabels = new Set(
    revisions.flatMap((r) => r.payload.flatMap((p) => ("label" in p && typeof p.label === "string" ? [p.label] : [])))
  );

  const handleAddLabel = () => {
    setDraftLabels([
      ...draftLabels,
      {
        id: `label_${draftLabels.length + 1}`,
        name: `Label ${draftLabels.length + 1}`,
        meaning: "",
        color: "#7FD0FF",
        key: draftLabels.length < 9 ? String(draftLabels.length + 1) : null,
        order: draftLabels.length,
        archived: false
      }
    ]);
  };

  const handleSaveTemplate = async () => {
    try {
      const parsed: unknown = JSON.parse(tplJson);
      const res = validateTemplate(parsed);
      if (!res.ok) {
        setTplMsg(res.errors.map((e) => `${e.path}: ${e.message} (${e.fix})`).join(" | "));
        return;
      }
      await saveTemplate(res.value);
      setTplMsg(t("settings:templateValid"));
    } catch (err) {
      setTplMsg(err instanceof Error ? err.message : t("settings:templateInvalid"));
    }
  };

  const handleDownloadTemplate = () => {
    const blob = new Blob([tplJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "project.sorot-template.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <h1 style={{ fontSize: "26px" }}>{t("settings:setupTitle")}</h1>
      <p style={{ fontSize: "15px", maxWidth: "62ch" }}>{t("settings:setupLead")}</p>

      <Tabs
        label={t("settings:setupTitle")}
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "labels" as const, name: t("settings:tabLabels") },
          ...(isVerify ? [{ key: "signoff" as const, name: t("verify:signOffTab") }] : []),
          { key: "guideline" as const, name: t("settings:tabGuideline") },
          ...(isVerify ? [] : [{ key: "tags" as const, name: t("settings:tabTags") }]),
          { key: "template" as const, name: t("settings:tabTemplate") },
          { key: "project" as const, name: t("settings:tabProject") },
          ...(store.capabilities.auth ? [{ key: "connections" as const, name: t("settings:tabConnections") }] : [])
        ]}
      />

      {tab === "labels" && (
        <Card>
          <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
            {draftLabels.map((lbl, idx) => {
              const ratio = contrastRatio("#17201D", lbl.color);
              const similar = draftLabels.find(
                (other, oIdx) => oIdx !== idx && !other.archived && areColorsTooCloseInDeutan(lbl.color, other.color)
              );
              return (
                <div
                  key={lbl.id}
                  style={{
                    border: "1px solid var(--sorot-border)",
                    borderRadius: "10px",
                    padding: "10px",
                    display: "flex",
                    flexDirection: "column",
                    gap: "6px"
                  }}
                >
                  <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                    <input
                      className="sorot-input"
                      style={{ maxWidth: "160px" }}
                      value={lbl.name}
                      onChange={(e) => setDraftLabels(draftLabels.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
                      aria-label={t("settings:labelName")}
                    />
                    <input
                      className="sorot-input"
                      style={{ maxWidth: "240px" }}
                      value={lbl.meaning}
                      placeholder={t("settings:labelMeaning")}
                      onChange={(e) => setDraftLabels(draftLabels.map((x, i) => (i === idx ? { ...x, meaning: e.target.value } : x)))}
                    />
                    <input
                      type="color"
                      value={lbl.color}
                      onChange={(e) => setDraftLabels(draftLabels.map((x, i) => (i === idx ? { ...x, color: e.target.value } : x)))}
                      aria-label={t("settings:labelColor")}
                    />
                    <Badge bg={lbl.color}>{lbl.name}</Badge>
                    <Button
                      onClick={() => setDraftLabels(draftLabels.map((x, i) => (i === idx ? { ...x, archived: !x.archived } : x)))}
                    >
                      {lbl.archived ? t("settings:archived") : t("settings:archiveLabel")}
                    </Button>
                  </div>
                  {ratio < 4.5 && (
                    <div style={{ fontSize: "12px", fontWeight: 600 }}>{t("settings:contrastWarn", { ratio })}</div>
                  )}
                  {similar && <div style={{ fontSize: "12px" }}>{t("settings:deutanWarn", { other: similar.name })}</div>}
                  {lbl.archived && usedLabels.has(lbl.id) && <div style={{ fontSize: "12px" }}>{t("settings:archiveInUseWarn")}</div>}
                </div>
              );
            })}
            <div style={{ display: "flex", gap: "8px" }}>
              <Button onClick={handleAddLabel}>{t("common:add")}</Button>
              <Button variant="primary" onClick={() => void saveNewLabelSet(draftLabels, draftFields)}>
                {t("settings:saveNewVersion")}
              </Button>
            </div>
          </div>
        </Card>
      )}

      {tab === "guideline" && (
        <Card>
          <p style={{ fontWeight: 600, marginBottom: "8px" }}>{t("settings:guidelineVersion", { version: activeGuideline?.version ?? 1 })}</p>
          <textarea className="sorot-input" rows={10} value={guidelineText} onChange={(e) => setGuidelineText(e.target.value)} />
          <div style={{ marginTop: "10px" }}>
            <Button variant="primary" onClick={() => void saveNewGuideline(guidelineText).then(() => setStale(false), () => setStale(true))}>
              {t("settings:saveNewVersion")}
            </Button>
            {stale && (
              <p role="alert" style={{ marginTop: "8px", fontWeight: 600 }}>
                {t("settings:guidelineStale")}
              </p>
            )}
          </div>
        </Card>
      )}

      {tab === "tags" && (
        <Card>
          {draftFields.map((f, idx) => (
            <div key={f.id} style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "8px" }}>
              <input
                className="sorot-input"
                style={{ maxWidth: "180px" }}
                value={f.name}
                onChange={(e) => setDraftFields(draftFields.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))}
              />
              <Badge>{f.kind}</Badge>
              <Badge>{f.filledBy}</Badge>
              <label style={{ fontSize: "13px", display: "flex", alignItems: "center", gap: "4px" }}>
                <input
                  type="checkbox"
                  checked={f.visibleToAnnotator}
                  onChange={(e) =>
                    setDraftFields(draftFields.map((x, i) => (i === idx ? { ...x, visibleToAnnotator: e.target.checked } : x)))
                  }
                />
                {t("settings:tagVisible")}
              </label>
            </div>
          ))}
          <Button variant="primary" onClick={() => void saveNewLabelSet(draftLabels, draftFields)}>
            {t("settings:saveNewVersion")}
          </Button>
        </Card>
      )}

      {tab === "template" && (
        <Card>
          <textarea
            className="sorot-input"
            rows={14}
            style={{ fontFamily: "monospace", fontSize: "13px" }}
            value={tplJson}
            onChange={(e) => setTplJson(e.target.value)}
          />
          {tplMsg && <p style={{ fontSize: "13px", marginTop: "8px" }}>{tplMsg}</p>}
          <div style={{ display: "flex", gap: "8px", marginTop: "10px" }}>
            <Button variant="primary" onClick={() => void handleSaveTemplate()}>
              {t("common:save")}
            </Button>
            <Button onClick={handleDownloadTemplate}>{t("settings:downloadTemplate")}</Button>
          </div>
        </Card>
      )}

      {tab === "project" && <ProjectDetails />}
      {tab === "connections" && <Connections />}
      {tab === "signoff" && isVerify && <SignOffSettings key={activeProjectId} />}
    </div>
  );
}
