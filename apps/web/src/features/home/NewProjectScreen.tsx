import { useState } from "react";
import { useTranslation } from "react-i18next";
import { instantiateTemplate, type BuiltinTemplateId } from "@sorot/template";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";

/**
 * Templates whose whole path works: import, label, review and export.
 * The other built-in ones have no labeling screen yet, so offering them would lead nowhere.
 */
export const READY_TEMPLATES = [
  "highlight",
  "sentiment",
  "text_pair",
  "translation",
  "summarization",
  "reading_qa",
  "caption",
  "vqa",
  "compare",
  "object_boxes",
  "ocr",
  "doc_fields",
  "conversation",
  "instruction",
  "keypoints",
  "mask",
  "pdf_doc",
  "label_tree",
  "audio_transcript",
  "video_tracks",
  "signal",
  "medical_slices"
] as const satisfies readonly BuiltinTemplateId[];

export function NewProjectScreen() {
  const { t } = useTranslation();
  const { locale, store, createProject, openProject, setRoute, projects } = useAppStore();
  const online = store.capabilities.auth;
  const [templateId, setTemplateId] = useState<BuiltinTemplateId>("highlight");
  const [templateLocale, setTemplateLocale] = useState<"id" | "en">(locale);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [loadSamples, setLoadSamples] = useState(!online);
  const [perItem, setPerItem] = useState(2);
  const [blindMode, setBlindMode] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pii, setPii] = useState(false);
  const [dataset, setDataset] = useState("");
  const [revision, setRevision] = useState("");
  const [overlap, setOverlap] = useState(0.1);
  const [trainFile, setTrainFile] = useState<File | null>(null);
  const [testFile, setTestFile] = useState<File | null>(null);
  const [guideline, setGuideline] = useState("");
  const chosen = instantiateTemplate(templateId, templateLocale);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      if (pii) {
        if (!trainFile || !testFile || !dataset.trim() || !revision.trim()) throw new Error("missing");
        const form = new FormData();
        form.set("train", trainFile);
        form.set("test", testFile);
        form.set("projectName", name.trim() || "PII");
        form.set("dataset", dataset.trim());
        form.set("revision", revision.trim());
        form.set("overlap", String(overlap));
        const res = await fetch("/api/verify/import-files", { method: "POST", credentials: "include", body: form });
        if (!res.ok) throw new Error("import");
        const body = (await res.json()) as { projectId: string; jobId: string };
        let finished = false;
        for (let i = 0; i < 500; i += 1) {
          const status = await fetch(`/api/jobs/${body.jobId}`, { credentials: "include" });
          if (!status.ok) throw new Error("import");
          const progress = (await status.json()) as { status: string };
          if (progress.status === "done") {
            finished = true;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
        if (!finished) throw new Error("import");
        await openProject(body.projectId, "data");
        return;
      }
      const project = await createProject({ name, description, templateId, templateLocale, perItem, blindMode, loadSamples });
      await openProject(project.id, "data");
      if (guideline.trim()) await useAppStore.getState().saveNewGuideline(guideline.trim());
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px", maxWidth: "980px" }}>
      <div>
        <h1 style={{ fontSize: "32px" }}>{t("home:projects.new")}</h1>
        <p>{t("home:wizard.lead")}</p>
      </div>

      {online && (
        <label className="sorot-check">
          <input type="checkbox" checked={pii} onChange={(e) => setPii(e.target.checked)} />
          {t("home:wizard.piiProject")}
        </label>
      )}
      {pii && (
        <Card>
          <label>
            {t("home:wizard.projectName")}
            <input className="sorot-input" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            {t("home:wizard.dataset")}
            <input className="sorot-input" value={dataset} onChange={(e) => setDataset(e.target.value)} />
          </label>
          <label>
            {t("home:wizard.revision")}
            <input className="sorot-input" value={revision} onChange={(e) => setRevision(e.target.value)} />
          </label>
          <label>
            {t("home:wizard.overlap")}
            <input className="sorot-input" type="number" min={0} max={1} step={0.05} value={overlap} onChange={(e) => setOverlap(Number(e.target.value))} />
          </label>
          <label>
            {t("home:wizard.trainFile")}
            <input type="file" accept=".parquet" onChange={(e) => setTrainFile(e.target.files?.[0] ?? null)} />
          </label>
          <label>
            {t("home:wizard.testFile")}
            <input type="file" accept=".parquet" onChange={(e) => setTestFile(e.target.files?.[0] ?? null)} />
          </label>
        </Card>
      )}
      {!pii && <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
        <legend style={{ fontSize: "18px", fontWeight: 700, marginBottom: "10px" }}>{t("home:wizard.pickTemplate")}</legend>
        <div className="sorot-projects">
          {READY_TEMPLATES.map((id) => {
            const tpl = instantiateTemplate(id, locale);
            return (
              <button
                key={id}
                type="button"
                className="sorot-pii-choice"
                aria-pressed={templateId === id}
                onClick={() => setTemplateId(id)}
              >
                <strong style={{ fontSize: "16px" }}>{tpl.name}</strong>
                <span>{tpl.description}</span>
              </button>
            );
          })}
        </div>
      </fieldset>}

      {!pii && <Card>
        <div className="sorot-form">
          <label>
            {t("home:wizard.projectName")}
            <input className="sorot-input" value={name} placeholder={chosen.name} maxLength={120} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            {t("home:wizard.projectDesc")}
            <input className="sorot-input" value={description} maxLength={400} onChange={(e) => setDescription(e.target.value)} />
          </label>
          <label>
            {t("home:wizard.templateLocale")}
            <select className="sorot-input" value={templateLocale} onChange={(e) => setTemplateLocale(e.target.value as "id" | "en")}>
              <option value="id">{t("home:wizard.localeId")}</option>
              <option value="en">{t("home:wizard.localeEn")}</option>
            </select>
            <small>{t("home:wizard.templateLocaleHint")}</small>
          </label>
          <label>
            {t("home:wizard.perItem")}
            <input
              type="number"
              min={1}
              max={10}
              className="sorot-input"
              value={perItem}
              onChange={(e) => setPerItem(Math.min(10, Math.max(1, Number(e.target.value) || 1)))}
            />
          </label>
          <label className="sorot-check">
            <input type="checkbox" checked={blindMode} onChange={(e) => setBlindMode(e.target.checked)} />
            {t("home:wizard.blindMode")}
          </label>
          <label className="sorot-check">
            <input type="checkbox" checked={loadSamples} onChange={(e) => setLoadSamples(e.target.checked)} />
            {t("home:wizard.sampleCount")}
          </label>
          <label>
            {t("home:wizard.guideline")}
            <textarea className="sorot-input" value={guideline} maxLength={4000} onChange={(e) => setGuideline(e.target.value)} />
          </label>
        </div>
        {(chosen.answers[0]?.options ?? []).length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center", marginTop: "14px" }}>
            <span style={{ fontSize: "14px", fontWeight: 600 }}>{t("home:wizard.startLabels")}</span>
            {(chosen.answers[0]?.options ?? []).map((opt) => {
              const label = typeof opt === "string" ? { name: opt, color: undefined } : opt;
              return (
                <Badge key={label.name} bg={label.color ?? "var(--sorot-active)"}>
                  {label.name}
                </Badge>
              );
            })}
          </div>
        )}
      </Card>}

      {failed && <Card role="alert">{t("home:wizard.failed")}</Card>}
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        <Button variant="ink" disabled={busy} onClick={() => void create()}>
          {t(busy ? "home:wizard.creating" : "home:wizard.finish")}
        </Button>
        {projects.length > 0 && <Button onClick={() => setRoute("projects")}>{t("common:cancel")}</Button>}
      </div>
    </div>
  );
}
