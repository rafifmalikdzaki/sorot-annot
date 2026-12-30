import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { busiestPair, deriveItemStatus, latestSubmitted, type AnnotationRevision } from "@sorot/core";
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
import { bootstrapCI, cohenKappa, evaluateFormula } from "@sorot/metrics";
import { formatNumber } from "@sorot/i18n";
import { agreementSet, watch } from "@sorot/quality";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { Tabs } from "../../ui/Tabs";
import { MetricCalculator, MetricPicker } from "./MetricTools";
import { buildPyodideSandboxConfig } from "../formulas/PyodideSandbox";

const FORMULA_LANG_OPTIONS = [
  { id: "lod", label: "LoD" },
  { id: "latex", label: "LaTeX" },
  { id: "python", label: "Python (Pyodide)" }
] as const;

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
  const [tab, setTab] = useState<"agreement" | "calculator" | "picker">("agreement");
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

  const [formulaInput, setFormulaInput] = useState("{FIXED [fakultas] : KAPPA([A],[B])}");
  const [formulaLang, setFormulaLang] = useState<"lod" | "latex" | "python">("lod");
  const [formulaOut, setFormulaOut] = useState<string | null>(null);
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
  const [copied, setCopied] = useState(false);
  const [deliveryTarget, setDeliveryTarget] = useState<"huggingface" | "zenodo">("huggingface");
  const [deliveryRepo, setDeliveryRepo] = useState("lab/sorot-dataset");
  const [deliveryPrivate, setDeliveryPrivate] = useState(true);
  const [deliveryCheckSummary, setDeliveryCheckSummary] = useState<string | null>(null);

  // Pre-randomized fixed agreement set (never test/training items)
  const fixedAgreementIds = useMemo(() => {
    if (!project) return new Set<string>();
    const ids = items.filter((i) => i.inAgreementSet).map((i) => i.id);
    return agreementSet(ids, { size: Math.max(ids.length, 1), project: project.id });
  }, [items, project]);

  const pairedRows = useMemo(() => {
    const answered = items
      .filter((item) => fixedAgreementIds.has(item.id))
      .map((item) => ({ item, latest: latestSubmitted(revisions.filter((r) => r.itemId === item.id)) }));
    const pair = busiestPair(answered.map((x) => x.latest.map((r) => r.actorId)));
    const out: Array<{ itemId: string; A: string; B: string; fakultas: string; gVer: number }> = [];
    if (!pair) return out;
    const labelOf = (rev: AnnotationRevision) =>
      rev.payload.find((p) => p.type === "class" || p.type === "span")?.label ?? "__empty__";
    for (const { item, latest } of answered) {
      const a = latest.find((r) => r.actorId === pair[0]);
      const b = latest.find((r) => r.actorId === pair[1]);
      if (!a || !b) continue;
      out.push({
        itemId: item.id,
        A: labelOf(a),
        B: labelOf(b),
        fakultas: String(item.datasetTags.fakultas ?? "unknown"),
        gVer: Math.max(a.guidelineVersion, b.guidelineVersion)
      });
    }
    return out;
  }, [items, revisions, fixedAgreementIds]);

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

  const statuses = items.map((item) =>
    deriveItemStatus(
      revisions.filter((r) => r.itemId === item.id),
      decisions.filter((d) => d.itemId === item.id)
    )
  );
  const approvedCount = statuses.filter((s) => s === "approved").length;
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

  const handleEvaluateFormula = () => {
    if (formulaLang === "python") {
      const cfg = buildPyodideSandboxConfig(typeof window !== "undefined" ? window.location.origin : "https://sorot.app");
      setFormulaOut(`sandbox="${cfg.sandbox}" (${cfg.timeoutMs}ms) — ${t("results:pythonNotice")}`);
      return;
    }
    try {
      const res = evaluateFormula(formulaInput, pairedRows, formulaLang);
      setFormulaOut(
        res.defined
          ? String(typeof res.value === "number" ? formatNumber(res.value, locale, { maximumFractionDigits: 4 }) : res.value)
          : t("results:metricUndefined", { reason: res.reason ?? "unknown" })
      );
    } catch (err) {
      setFormulaOut(err instanceof Error ? err.message : String(err));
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
          { key: "picker" as const, name: t("metrics:tabPicker") }
        ]}
      />
      {tab === "calculator" && <MetricCalculator answers={pairedRows} />}
      {tab === "picker" && <MetricPicker />}
      {tab === "agreement" && (
        <>
      <h1 style={{ fontSize: "26px" }}>{t("results:title")}</h1>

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
                title={`#${idx + 1} (${row.fakultas}) G${row.gVer}`}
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

      <Card>
        <h2 style={{ fontSize: "18px", marginBottom: "8px" }}>{t("results:customFormula")}</h2>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "8px" }}>
          <select
            className="sorot-input"
            style={{ width: "auto" }}
            value={formulaLang}
            onChange={(e) => setFormulaLang(e.target.value as "lod" | "latex" | "python")}
          >
            {FORMULA_LANG_OPTIONS.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          <input
            className="sorot-input"
            style={{ flex: 1, minWidth: "220px", fontFamily: "monospace" }}
            value={formulaInput}
            onChange={(e) => setFormulaInput(e.target.value)}
            aria-label={t("results:formulaInput")}
          />
          <Button variant="primary" onClick={handleEvaluateFormula}>
            {t("results:formulaEval")}
          </Button>
        </div>
        {formulaOut && <Badge bg="var(--sorot-paper)">{formulaOut}</Badge>}
      </Card>

      <Card>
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
      </Card>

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
