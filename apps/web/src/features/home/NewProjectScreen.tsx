import { useState } from "react";
import { useTranslation } from "react-i18next";
import { instantiateTemplate, type BuiltinTemplateId } from "@sorot/template";
import { createAuthClient } from "@sorot/store-server";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { importLocalFileIntoProject } from "../data/importLocalFile";

/**
 * Templates whose whole path works: import, label, review and export.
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
  "pdf_doc",
  "audio_transcript",
  "video_tracks",
  "signal",
  "label_tree",
  "mask",
  "medical_slices"
] as const satisfies readonly BuiltinTemplateId[];

const STEPS = ["project", "source", "map", "invite", "start"] as const;

export function NewProjectScreen() {
  const { t } = useTranslation();
  const { locale, store, createProject, openProject, setRoute, projects, apiBaseUrl, appendItems, revisions } = useAppStore();
  const online = store.capabilities.auth;
  const [step, setStep] = useState<(typeof STEPS)[number]>("project");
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
  const [projectId, setProjectId] = useState<string | null>(null);
  const [sourceNote, setSourceNote] = useState<string | null>(null);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [textColumn, setTextColumn] = useState("text");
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
          const progress = (await status.json()) as { status: string; cursor?: number; total?: number };
          setSourceNote(t("home:wizard.importProgress", { done: progress.cursor ?? 0, total: progress.total ?? 0 }));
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
      if (guideline.trim()) await useAppStore.getState().saveNewGuideline(guideline.trim());
      setProjectId(project.id);
      if (!online) {
        await openProject(project.id, "data");
        return;
      }
      setStep("source");
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };

  const invite = async () => {
    if (!projectId) return;
    const res = await createAuthClient(apiBaseUrl).createInvitation({ projectId, role: "annotator" });
    if (res.ok && res.data.inviteUrl) setInviteUrl(res.data.inviteUrl);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px", maxWidth: "980px" }}>
      <div>
        <h1 style={{ fontSize: "32px" }}>{t("home:projects.new")}</h1>
        <p>{t("home:wizard.lead")}</p>
        {online && !pii && <p>{t(`home:wizard.step.${step}`)}</p>}
      </div>

      {online && step === "project" && (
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
          {sourceNote && <p>{sourceNote}</p>}
        </Card>
      )}
      {!pii && step === "project" && <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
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

      {!pii && step === "project" && <Card>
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

      {!pii && step === "source" && projectId && (
        <Card>
          <h2 style={{ fontSize: "18px" }}>{t("home:wizard.step.source")}</h2>
          <p>{t("home:wizard.sourceHint")}</p>
          <input
            type="file"
            accept=".csv,.tsv,.json,.jsonl,.parquet"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (!file || !projectId) return;
              e.target.value = "";
              void (async () => {
                setBusy(true);
                setFailed(false);
                setSourceNote(t("common:loading"));
                try {
                  if (file.name.endsWith(".parquet")) {
                    const uploaded = await fetch(`/api/projects/${projectId}/sources/upload`, {
                      method: "POST",
                      credentials: "include",
                      headers: { "content-type": "application/vnd.apache.parquet" },
                      body: file
                    });
                    if (!uploaded.ok) throw new Error("upload");
                    const probe = (await uploaded.json()) as { sourceId: string; columns: string[] };
                    setTextColumn(probe.columns.includes("text") ? "text" : (probe.columns[0] ?? "text"));
                    setSourceNote(probe.sourceId);
                    setStep("map");
                    return;
                  }
                  const imported = await importLocalFileIntoProject(
                    projectId,
                    file,
                    revisions.length > 0,
                    appendItems
                  );
                  setSourceNote(t("home:wizard.importedRows", { count: imported.itemCount }));
                  setStep("invite");
                } catch {
                  setFailed(true);
                  setSourceNote(null);
                } finally {
                  setBusy(false);
                }
              })();
            }}
          />
          <Button onClick={() => setStep("invite")}>{t("home:wizard.skipSource")}</Button>
        </Card>
      )}

      {!pii && step === "map" && projectId && (
        <Card>
          <h2 style={{ fontSize: "18px" }}>{t("home:wizard.step.map")}</h2>
          <label>
            {t("data:textColumn")}
            <input className="sorot-input" value={textColumn} onChange={(e) => setTextColumn(e.target.value)} />
          </label>
          <Button
            variant="primary"
            onClick={() => {
              if (!sourceNote) {
                setStep("invite");
                return;
              }
              void fetch(`/api/projects/${projectId}/sources`, {
                method: "POST",
                credentials: "include",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ sourceId: sourceNote, kind: "local_file", ref: "upload.parquet", revision: "1", columnsMap: { text: textColumn } })
              }).then(() => setStep("invite")).catch(() => setFailed(true));
            }}
          >
            {t("home:wizard.next")}
          </Button>
        </Card>
      )}

      {!pii && step === "invite" && (
        <Card>
          <h2 style={{ fontSize: "18px" }}>{t("home:wizard.step.invite")}</h2>
          <Button onClick={() => void invite()}>{t("home:wizard.inviteNow")}</Button>
          {inviteUrl && <code style={{ display: "block", marginTop: "8px", wordBreak: "break-all" }}>{inviteUrl}</code>}
          <Button onClick={() => setStep("start")}>{t("home:wizard.next")}</Button>
        </Card>
      )}

      {!pii && step === "start" && projectId && (
        <Card>
          <h2 style={{ fontSize: "18px" }}>{t("home:wizard.step.start")}</h2>
          <Button variant="ink" onClick={() => void openProject(projectId, "data")}>{t("home:wizard.startProject")}</Button>
        </Card>
      )}

      {failed && <Card role="alert">{t("home:wizard.failed")}</Card>}
      {(pii || step === "project") && (
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <Button variant="ink" disabled={busy} onClick={() => void create()}>
            {t(busy ? "home:wizard.creating" : "home:wizard.finish")}
          </Button>
          {projects.length > 0 && <Button onClick={() => setRoute("projects")}>{t("common:cancel")}</Button>}
        </div>
      )}
    </div>
  );
}
