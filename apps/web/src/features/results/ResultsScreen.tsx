import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  buildCocoJson,
  buildConllBio,
  buildDpoPreferencesJsonl,
  buildExport,
  buildPaddleOcrExport,
  buildParquetBuffer,
  buildReportPdf,
  buildSpacyJsonl,
  buildSquad2Json,
  buildTrlChatJsonl,
  buildYoloExport,
  type ExportScope,
  type SorotBundle,
  type TabularFormat
} from "@sorot/format";
import { createHuggingFaceDestination, createZenodoDraftDestination } from "@sorot/destinations";
import { bootstrapCI, cohenKappa } from "@sorot/metrics";
import { formatNumber } from "@sorot/i18n";
import { watch } from "@sorot/quality";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { Tabs } from "../../ui/Tabs";
import { useLabels, useRows } from "../overview/hooks";
import { MetricCalculator, MetricPicker } from "./MetricTools";
import { FormulaStudio } from "./FormulaStudio";
import { usePairedRows } from "./pairs";

const SCOPE_OPTIONS: Array<{ id: ExportScope; label: string }> = [
  { id: "annotations", label: "annotations" },
  { id: "final", label: "final" },
  { id: "reviews", label: "reviews" },
  { id: "agreement", label: "agreement" }
];

const FORMAT_OPTIONS = [
  { id: "csv", label: "CSV" },
  { id: "csv_excel", label: "CSV (Excel)" },
  { id: "tsv", label: "TSV" },
  { id: "json", label: "JSON" },
  { id: "jsonl", label: "JSONL" },
  { id: "conll", label: "CoNLL BIO" },
  { id: "spacy", label: "spaCy JSONL" },
  { id: "parquet", label: "Parquet" },
  { id: "coco", label: "COCO JSON" },
  { id: "yolo", label: "YOLO" },
  { id: "trl_chat", label: "TRL Chat JSONL" },
  { id: "dpo", label: "DPO Preferences JSONL" },
  { id: "paddleocr", label: "PaddleOCR" },
  { id: "squad2", label: "SQuAD 2" },
  { id: "pdf", label: "PDF Report" }
] as const;

const DELIVERY_TARGETS = [
  { id: "huggingface", label: "Hugging Face Hub" },
  { id: "zenodo", label: "Zenodo (Draft)" }
] as const;

const CONVERT_SAMPLE_FORMATS = [
  { id: "coco_instances", family: "image" },
  { id: "voc_detection", family: "image" },
  { id: "yolo_ultralytics", family: "image" },
  { id: "brat", family: "text" },
  { id: "uima_xmi", family: "text" },
  { id: "lhotse", family: "audio" },
  { id: "dicom_seg", family: "medical" }
];

export function ResultsScreen() {
  const { t } = useTranslation();
  const loadFullProject = useAppStore((s) => s.loadFullProject);
  const itemTotal = useAppStore((s) => s.itemTotal);
  const apiBaseUrl = useAppStore((s) => s.apiBaseUrl);
  const [exportLink, setExportLink] = useState<string | null>(null);
  const [tab, setTab] = useState<"agreement" | "calculator" | "picker" | "studio">("agreement");
  const {
    activeProjectId,
    projects,
    workspace,
    templates,
    members,
    labelSets,
    guidelines,
    items,
    revisions,
    decisions,
    sampleFieldRevisions,
    threads,
    recipes,
    quarantineRows,
    locale
  } = useAppStore();

  const project = projects.find((p) => p.id === activeProjectId) ?? null;
  const activeTemplate = activeProjectId ? templates[activeProjectId] : undefined;
  const online = useAppStore((s) => s.store.capabilities.auth);
  const role = useAppStore((s) => s.role);
  const canExport = role === "admin" || role === "organizer";
  const [scope, setScope] = useState<ExportScope>("annotations");
  const [format, setFormat] = useState<
    | TabularFormat
    | "conll"
    | "spacy"
    | "parquet"
    | "coco"
    | "yolo"
    | "trl_chat"
    | "dpo"
    | "paddleocr"
    | "squad2"
    | "pdf"
  >("csv");
  const [anonymize, setAnonymize] = useState(true);
  useEffect(() => {
    if (online && activeProjectId && itemTotal > 2000) return;
    void loadFullProject();
  }, [loadFullProject, itemTotal, activeProjectId, apiBaseUrl, online]);

  const [copied, setCopied] = useState(false);
  const [deliveryTarget, setDeliveryTarget] = useState<"huggingface" | "zenodo">("huggingface");
  const [deliveryRepo, setDeliveryRepo] = useState("lab/sorot-dataset");
  const [deliveryPrivate, setDeliveryPrivate] = useState(true);
  const [deliveryCheckSummary, setDeliveryCheckSummary] = useState<string | null>(null);

  // Pre-randomized fixed agreement set (never test/training items)
  const { fixed: fixedAgreementIds, pairs: pairedRows } = usePairedRows();
  const rows = useRows();
  const labels = useLabels();
  const shownLabel = (id: string) => (id === "__empty__" ? t("overview:noLabel") : labels.name(id));

  const kappaMetric = useMemo(
    () =>
      cohenKappa(
        pairedRows.map((r) => r.A),
        pairedRows.map((r) => r.B)
      ),
    [pairedRows]
  );

  const kappaCi = useMemo(
    () =>
      bootstrapCI(
        pairedRows.length,
        (idxs) =>
          cohenKappa(
            idxs.map((i) => pairedRows[i]!.A),
            idxs.map((i) => pairedRows[i]!.B)
          ),
        { iterations: 200, seed: 42 }
      ),
    [pairedRows]
  );

  const approvedCount = rows.filter((r) => r.state === "done").length;
  const watchSample = watch(approvedCount, Math.max(items.length, 0));

  if (!project || !workspace || !activeTemplate) {
    return <Card>{t("results:title")}</Card>;
  }

  const bundle: SorotBundle = {
    format_version: 1,
    position_unit: "unicode_code_point",
    exportedAt: new Date().toISOString(),
    workspace,
    project,
    template: activeTemplate,
    members,
    labelSetVersions: labelSets,
    guidelineVersions: guidelines,
    items,
    assignments: [],
    revisions,
    decisions,
    sampleFieldRevisions,
    threads,
    importRecipes: recipes,
    quarantineRows
  };

  const previewResult =
    format === "conll"
      ? buildConllBio(bundle)
      : format === "spacy"
        ? buildSpacyJsonl(bundle)
        : format === "coco"
          ? buildCocoJson(bundle)
          : format === "yolo"
            ? buildYoloExport(bundle)
            : format === "trl_chat"
              ? buildTrlChatJsonl(bundle)
              : format === "dpo"
                ? buildDpoPreferencesJsonl(bundle)
                : format === "paddleocr"
                  ? buildPaddleOcrExport(bundle)
                  : format === "squad2"
                    ? buildSquad2Json(bundle)
                    : format === "parquet" || format === "pdf"
                      ? null
                      : buildExport(bundle, { format, scope, anonymize });

  const pct = items.length ? Math.round((fixedAgreementIds.size / items.length) * 100) : 0;
  const kappaSentence = t("results:kappaSentence", {
    n: pairedRows.length,
    percent: pct,
    kappa: kappaMetric.defined
      ? formatNumber(kappaMetric.value, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
      : "—",
    lo: kappaCi ? formatNumber(kappaCi[0], locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—",
    hi: kappaCi ? formatNumber(kappaCi[1], locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"
  });

  const handleCopySentence = async () => {
    try {
      await navigator.clipboard.writeText(kappaSentence);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard optional in non-HTTPS test contexts
    }
  };

  const handleCheckDelivery = async () => {
    const dest =
      deliveryTarget === "huggingface"
        ? createHuggingFaceDestination()
        : createZenodoDraftDestination("");
    const jsonText = JSON.stringify(bundle);
    const check = await dest.check({
      projectId: project.id,
      projectVersion: 1,
      ref: deliveryRepo,
      private: deliveryPrivate,
      includesRealNames: !anonymize,
      files: [{ path: "sorot/annotations.json", content: jsonText, contentType: "application/json" }]
    });
    const summary = [
      check.ok ? "OK" : "BLOCKED",
      `${check.totalBytes} B`,
      ...check.warnings,
      ...check.errors
    ].join(" | ");
    setDeliveryCheckSummary(summary);
  };

  const handleDownload = () => {
    if (online && activeProjectId && canExport) {
      void (async () => {
        const started = await fetch(`${apiBaseUrl}/api/projects/${activeProjectId}/jobs`, {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ kind: "export", format, scope, anonymize })
        });
        if (!started.ok) return;
        const job = (await started.json()) as { id: string };
        for (let i = 0; i < 500; i += 1) {
          await fetch(`${apiBaseUrl}/api/jobs/${job.id}/step`, { method: "POST", credentials: "include" });
          const status = await fetch(`${apiBaseUrl}/api/jobs/${job.id}`, { credentials: "include" });
          if (!status.ok) return;
          const body = (await status.json()) as { status: string; download?: string | null };
          if (body.status === "done") {
            if (body.download) {
              setExportLink(body.download);
              window.location.href = body.download;
            }
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
      })();
      return;
    }
    if (format === "parquet") {
      const buf = buildParquetBuffer(bundle, { hasImages: false });
      triggerDownload(new Blob([buf], { type: "application/octet-stream" }), "sorot-export.parquet");
      return;
    }
    if (format === "pdf") {
      const bytes = buildReportPdf(project.name, [
        kappaSentence,
        `Items: ${items.length}`,
        `Approved: ${approvedCount}`
      ]);
      triggerDownload(
        new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
          type: "application/pdf"
        }),
        "sorot-report.pdf"
      );
      return;
    }
    if (!previewResult) return;
    const f = previewResult.files[0]!;
    triggerDownload(new Blob([f.content], { type: f.mimeType }), f.name);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <Tabs
        label={t("results:title")}
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "agreement" as const, name: t("metrics:tabAgreement") },
          { key: "calculator" as const, name: t("metrics:tabCalculator") },
          { key: "studio" as const, name: t("studio:title") },
          { key: "picker" as const, name: t("metrics:tabPicker") }
        ]}
      />
      {tab === "calculator" && <MetricCalculator answers={pairedRows.map((r) => ({ A: shownLabel(r.A), B: shownLabel(r.B) }))} />}
      {tab === "studio" && <FormulaStudio key={project.id} />}
      {tab === "picker" && <MetricPicker />}
      {tab === "agreement" && (
        <>
      <h1 style={{ fontSize: "26px" }}>{t("results:title")}</h1>
      {exportLink && <p><a href={exportLink}>{t("results:exportFileReady")}</a></p>}

      <Card style={{ background: "var(--sorot-active)" }}>
        <h2 style={{ fontSize: "20px", marginBottom: "6px" }}>{t("results:agreementTitle")}</h2>
        <p style={{ fontSize: "16px", fontWeight: 600 }}>
          {kappaMetric.defined
            ? kappaSentence
            : t("results:metricUndefined", { reason: kappaMetric.reason })}
        </p>
        <p style={{ fontSize: "12px", marginTop: "6px" }}>{t("results:orderNote")}</p>
        <div style={{ marginTop: "10px", display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
          <Button variant="ink" onClick={() => void handleCopySentence()}>
            {copied ? t("common:copied") : t("results:copySentence")}
          </Button>
          <Badge>{`Wilson: ${watchSample.state}`}</Badge>
        </div>
      </Card>

      <Card>
        <h2 style={{ fontSize: "18px", marginBottom: "8px" }}>{t("results:diffMap")}</h2>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
          {pairedRows.map((row, idx) => {
            const same = row.A === row.B;
            return (
              <span
                key={row.itemId}
                title={`#${idx + 1} G${row.gVer}`}
                style={{
                  width: "16px",
                  height: "16px",
                  borderRadius: "4px",
                  border: "1px solid var(--sorot-ink)",
                  background: same ? "var(--sorot-label-1)" : "var(--sorot-label-2)",
                  display: "inline-block"
                }}
              />
            );
          })}
        </div>
      </Card>

      {canExport && <Card>
        <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("results:exportTitle")}</h2>
        <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", alignItems: "center", marginBottom: "10px" }}>
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("results:exportStepScope")}
            <select
              className="sorot-input"
              value={scope}
              onChange={(e) => setScope(e.target.value as ExportScope)}
              style={{ marginTop: "4px" }}
            >
              {SCOPE_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("results:exportStepFormat")}
            <select
              className="sorot-input"
              value={format}
              onChange={(e) => setFormat(e.target.value as typeof format)}
              style={{ marginTop: "4px" }}
            >
              {FORMAT_OPTIONS.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label style={{ fontSize: "13px", display: "flex", gap: "6px", alignItems: "center" }}>
            <input
              type="checkbox"
              checked={anonymize}
              onChange={(e) => setAnonymize(e.target.checked)}
            />
            {t("results:anonymizeNames")}
          </label>
        </div>

        {!anonymize && (
          <div style={{ fontSize: "12px", background: "var(--sorot-unsure)", padding: "6px 10px", borderRadius: "6px", marginBottom: "8px" }}>
            {t("results:deanonymizeWarning")}
          </div>
        )}
        {previewResult && previewResult.stats.neutralizedCells > 0 && (
          <div style={{ fontSize: "12px", marginBottom: "8px" }}>
            {t("results:neutralizedNotice", { count: previewResult.stats.neutralizedCells })}
          </div>
        )}
        {previewResult && previewResult.losses.length > 0 && (
          <div style={{ fontSize: "12px", background: "var(--sorot-paper)", padding: "8px", borderRadius: "8px", marginBottom: "8px" }}>
            <strong>{t("results:lossesTitle")}</strong>
            <ul>
              {previewResult.losses.map((l, i) => (
                <li key={i}>{l.message}</li>
              ))}
            </ul>
          </div>
        )}

        <Button variant="primary" onClick={handleDownload}>
          {t("results:exportStepDownload")}
        </Button>
      </Card>}

      <Card>
        <h2 style={{ fontSize: "18px", marginBottom: "6px" }}>{t("results:deliveryTitle")}</h2>
        <p style={{ fontSize: "13px", marginBottom: "10px" }}>{t("results:deliveryNotice")}</p>
        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "flex-end", marginBottom: "8px" }}>
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("results:deliveryTarget")}
            <select
              className="sorot-input"
              value={deliveryTarget}
              onChange={(e) => setDeliveryTarget(e.target.value as "huggingface" | "zenodo")}
              style={{ marginTop: "4px" }}
            >
              {DELIVERY_TARGETS.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>
          <label style={{ fontSize: "13px", fontWeight: 600 }}>
            {t("results:deliveryRepo")}
            <input
              type="text"
              className="sorot-input"
              value={deliveryRepo}
              onChange={(e) => setDeliveryRepo(e.target.value)}
              style={{ marginTop: "4px" }}
            />
          </label>
          <label style={{ fontSize: "13px", display: "flex", gap: "6px", alignItems: "center" }}>
            <input
              type="checkbox"
              checked={deliveryPrivate}
              onChange={(e) => setDeliveryPrivate(e.target.checked)}
            />
            {t("results:deliveryPrivate")}
          </label>
          <Button onClick={() => void handleCheckDelivery()}>{t("results:deliveryCheck")}</Button>
        </div>
        {deliveryCheckSummary && <Badge bg="var(--sorot-paper)">{deliveryCheckSummary}</Badge>}
      </Card>

      <Card>
        <h2 style={{ fontSize: "18px", marginBottom: "6px" }}>{t("results:allFormats")}</h2>
        <p style={{ fontSize: "13px", marginBottom: "8px" }}>{t("results:convertCmdHint")}</p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginBottom: "8px" }}>
          {CONVERT_SAMPLE_FORMATS.map((f) => (
            <Badge key={f.id}>{`${f.id} (${f.family})`}</Badge>
          ))}
        </div>
        <pre style={{ background: "var(--sorot-paper)", padding: "10px", borderRadius: "8px", overflowX: "auto", fontSize: "12px" }}>
          {"python tools/sorot-convert/convert.py export project.sorot.json coco_instances out/"}
        </pre>
      </Card>
        </>
      )}
    </div>
  );
}

function triggerDownload(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
