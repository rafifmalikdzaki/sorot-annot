import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { createId, deriveItemStatus, type Item } from "@sorot/core";
import { importSorotJson } from "@sorot/format";
import { applySchema, inferSchema, type InferredRole, type RawRow, type SchemaInferenceResult } from "@sorot/schema";
import { createHuggingFaceSource, createLocalBytesSource } from "@sorot/sources";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { itemFromMedia, uploadMedia } from "../media/upload";
import { filterItemsFuzzy } from "./fuzzy";

const ALL_ROLES: InferredRole[] = [
  "main_text",
  "pair_text",
  "image",
  "question",
  "legacy_label",
  "rater_label",
  "sample_tag",
  "id",
  "split",
  "keep",
  "do_not_import"
];

export function DataScreen() {
  const { t } = useTranslation();
  const {
    activeProjectId,
    items,
    revisions,
    decisions,
    labelSets,
    quarantineRows,
    actorId,
    appendItems,
    mergeBundleData,
    appendSampleFieldRevision
  } = useAppStore();

  const [pendingRows, setPendingRows] = useState<RawRow[] | null>(null);
  const [inferred, setInferred] = useState<SchemaInferenceResult | null>(null);
  const [hfDataset, setHfDataset] = useState("");
  const [hfSplit, setHfSplit] = useState("train");
  const [hfLimit, setHfLimit] = useState(50);
  const [hfStatus, setHfStatus] = useState<string | null>(null);
  const [hfLicense, setHfLicense] = useState<string | null>(null);
  const [hfFallback, setHfFallback] = useState<string[]>([]);
  const [mergeNotice, setMergeNotice] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [bulkTagId, setBulkTagId] = useState("fakultas");
  const [bulkTagVal, setBulkTagVal] = useState("FILKOM");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mediaNote, setMediaNote] = useState<string | null>(null);
  const online = useAppStore((s) => s.store.capabilities.auth);
  const template = useAppStore((s) => (activeProjectId ? s.templates[activeProjectId] : undefined));
  const wantsMedia = (template?.content ?? []).some((c) => ["image", "audio", "video", "pdf", "volume", "signal"].includes(c));

  const activeLabelSet = labelSets[labelSets.length - 1];

  const filteredItems = useMemo(
    () => filterItemsFuzzy(items, searchQuery, (it) => String(it.content.text ?? "")),
    [items, searchQuery]
  );

  const handleLocalUpload = async (file: File) => {
    setErrorMsg(null);
    setMergeNotice(null);
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const src = createLocalBytesSource(file.name, buf);
      const desc = await src.describe();
      const rows = await src.rows(0, Math.min(desc.rowCount ?? 10000, 10000));
      setPendingRows(rows);
      setInferred(inferSchema(rows));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t("errors:unsupportedFile"));
    }
  };

  const handleMergeUpload = async (file: File) => {
    setErrorMsg(null);
    try {
      const text = await file.text();
      const res = importSorotJson(text);
      const merged = await mergeBundleData({
        items: res.bundle.items,
        revisions: res.bundle.revisions,
        decisions: res.bundle.decisions,
        threads: res.bundle.threads
      });
      setMergeNotice(
        t("data:mergeSuccess", {
          items: merged.addedItems,
          revisions: merged.addedRevisions
        })
      );
      if (res.brokenQuotes.length > 0) {
        setErrorMsg(t("errors:brokenQuote"));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t("errors:unsupportedFile"));
    }
  };

  const handleHfPreview = async () => {
    setErrorMsg(null);
    setHfFallback([]);
    setHfStatus(t("common:loading"));
    try {
      const src = createHuggingFaceSource({
        dataset: hfDataset.trim(),
        split: hfSplit.trim() || "train",
        onRateLimit: (secs) => setHfStatus(t("data:hfRateLimit", { seconds: secs }))
      });
      const desc = await src.describe();
      setHfLicense(desc.license);
      setHfFallback(desc.fallbackReasons ?? []);
      const rows = await src.rows(0, Math.min(100, Math.max(1, hfLimit)));
      setPendingRows(rows);
      setInferred(inferSchema(rows));
      setHfStatus(null);
    } catch (err) {
      setHfStatus(null);
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const updateColumnRole = (colName: string, nextRole: InferredRole) => {
    if (!inferred) return;
    setInferred({
      ...inferred,
      columns: inferred.columns.map((c) => {
        if (c.column === colName) return { ...c, role: nextRole };
        // Single-instance role transfers old column to "keep"
        if (nextRole === "main_text" && c.role === "main_text") {
          return { ...c, role: "keep" };
        }
        return c;
      })
    });
  };

  const handleApplySchema = async () => {
    if (!activeProjectId || !pendingRows || !inferred) return;
    const res = applySchema(pendingRows, {
      projectId: activeProjectId,
      inferred,
      hasExistingAnnotations: revisions.length > 0
    });
    if (res.requiresConfirmation) {
      const ok = window.confirm(
        t("data:quarantineConfirm", { rate: Math.round(res.failureRate * 100) })
      );
      if (!ok) return;
    }
    await appendItems(res.items, res.quarantineRows, res.recipe);
    setPendingRows(null);
    setInferred(null);
  };

  const handleDownloadQuarantine = () => {
    const header = "row_index,reason,raw_json\r\n";
    const body = quarantineRows
      .map(
        (q) =>
          `${q.rowIndex},"${q.reason.replaceAll('"', '""')}","${JSON.stringify(q.raw).replaceAll('"', '""')}"`
      )
      .join("\r\n");
    const blob = new Blob([header + body], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "quarantine.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleBulkTag = async () => {
    if (!activeProjectId) return;
    for (const item of filteredItems) {
      await appendSampleFieldRevision({
        id: createId(),
        projectId: activeProjectId,
        itemId: item.id,
        fieldId: bulkTagId,
        actorId,
        value: bulkTagVal,
        createdAt: new Date().toISOString()
      });
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <h1 style={{ fontSize: "26px" }}>{t("data:title")}</h1>

      {errorMsg && (
        <Card style={{ background: "var(--sorot-label-2)" }} role="alert">
          {errorMsg}
        </Card>
      )}
      {mergeNotice && (
        <Card style={{ background: "var(--sorot-label-1)" }}>{mergeNotice}</Card>
      )}

      {wantsMedia && activeProjectId && (
        <Card>
          <h2 style={{ fontSize: "17px", marginBottom: "6px" }}>{t("data:importMedia")}</h2>
          <p style={{ fontSize: "13px", marginBottom: "10px" }}>{t("data:importMediaHint")}</p>
          <input
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/gif,audio/*,video/mp4,video/webm,application/pdf"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = "";
              void (async () => {
                setErrorMsg(null);
                setMediaNote(t("data:mediaWorking", { done: 0, total: files.length }));
                const added: Item[] = [];
                try {
                  for (const [i, file] of files.entries()) {
                    added.push(itemFromMedia(activeProjectId, await uploadMedia(file, activeProjectId, online)));
                    setMediaNote(t("data:mediaWorking", { done: i + 1, total: files.length }));
                  }
                  if (added.length > 0) await appendItems(added);
                  setMediaNote(t("data:mediaAdded", { count: added.length }));
                } catch (err) {
                  const code = err instanceof Error ? err.message : "";
                  setMediaNote(null);
                  setErrorMsg(t(code === "files_not_configured" ? "data:mediaNoStore" : code === "too_large" ? "data:mediaTooBig" : "data:mediaBad"));
                }
              })();
            }}
          />
          {mediaNote && <p style={{ fontSize: "13px", marginTop: "8px" }}>{mediaNote}</p>}
        </Card>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "14px" }}>
        <Card>
          <h2 style={{ fontSize: "17px", marginBottom: "6px" }}>{t("data:importLocal")}</h2>
          <p style={{ fontSize: "13px", marginBottom: "10px" }}>{t("data:importLocalHint")}</p>
          <input
            type="file"
            accept=".csv,.tsv,.json,.jsonl,.parquet"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleLocalUpload(f);
            }}
          />
        </Card>

        <Card>
          <h2 style={{ fontSize: "17px", marginBottom: "6px" }}>{t("data:mergeFile")}</h2>
          <input
            type="file"
            accept=".json"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleMergeUpload(f);
            }}
          />
        </Card>

        <Card>
          <h2 style={{ fontSize: "17px", marginBottom: "6px" }}>{t("data:importHf")}</h2>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            <input
              className="sorot-input"
              placeholder={t("data:hfDataset")}
              value={hfDataset}
              onChange={(e) => setHfDataset(e.target.value)}
            />
            <div style={{ display: "flex", gap: "8px" }}>
              <input
                className="sorot-input"
                placeholder={t("data:hfSplit")}
                value={hfSplit}
                onChange={(e) => setHfSplit(e.target.value)}
              />
              <input
                type="number"
                className="sorot-input"
                min={1}
                max={100}
                value={hfLimit}
                onChange={(e) => setHfLimit(Number(e.target.value) || 20)}
              />
            </div>
            <Button onClick={() => void handleHfPreview()}>{t("data:hfFetch")}</Button>
            {hfStatus && <div style={{ fontSize: "13px" }}>{hfStatus}</div>}
            <div style={{ fontSize: "12px" }}>
              {hfLicense ? t("data:hfLicense", { license: hfLicense }) : t("data:hfLicenseUnknown")}
            </div>
            {hfFallback.length > 0 && (
              <div style={{ fontSize: "12px" }}>
                {t("data:hfFallbackNotice", { reasons: hfFallback.join("; ") })}
              </div>
            )}
          </div>
        </Card>
      </div>

      {inferred && pendingRows && (
        <Card style={{ background: "var(--sorot-paper)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: "10px", marginBottom: "10px" }}>
            <div>
              <h2 style={{ fontSize: "20px" }}>{t("data:schemaTitle")}</h2>
              <div style={{ fontSize: "14px" }}>
                {t("data:schemaReason", {
                  template: inferred.suggestedTemplate,
                  layout: inferred.layout
                })}
              </div>
            </div>
            <div style={{ display: "flex", gap: "8px" }}>
              <Button onClick={() => setInferred(inferSchema(pendingRows))}>{t("data:reInfer")}</Button>
              <Button variant="primary" onClick={() => void handleApplySchema()}>
                {t("data:applySchema")}
              </Button>
            </div>
          </div>

          {inferred.questions.length > 0 && (
            <div style={{ marginBottom: "12px" }}>
              <strong>{t("data:questionsTitle")}</strong>
              <ul>
                {inferred.questions.map((q, idx) => (
                  <li key={idx} style={{ fontSize: "13px" }}>
                    {q.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "13px" }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "2px solid var(--sorot-ink)" }}>
                  <th style={{ padding: "6px" }}>{t("data:colColumn")}</th>
                  <th style={{ padding: "6px" }}>{t("data:colSample")}</th>
                  <th style={{ padding: "6px" }}>{t("data:colType")}</th>
                  <th style={{ padding: "6px" }}>{t("data:colRole")}</th>
                  <th style={{ padding: "6px" }}>{t("data:colReason")}</th>
                </tr>
              </thead>
              <tbody>
                {inferred.columns.map((c) => (
                  <tr key={c.column} style={{ borderBottom: "1px solid var(--sorot-border)" }}>
                    <td style={{ padding: "6px", fontWeight: 600 }}>
                      {c.column}{" "}
                      {c.needsCheck && <Badge bg="var(--sorot-unsure)">{t("data:needsCheck")}</Badge>}
                    </td>
                    <td style={{ padding: "6px" }}>{c.samples.slice(0, 2).map(String).join(", ")}</td>
                    <td style={{ padding: "6px" }}>{c.dataType}</td>
                    <td style={{ padding: "6px" }}>
                      <select
                        value={c.role}
                        onChange={(e) => updateColumnRole(c.column, e.target.value as InferredRole)}
                        className="sorot-input"
                        style={{ padding: "2px 6px", fontSize: "13px" }}
                      >
                        {ALL_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td style={{ padding: "6px" }}>{c.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {quarantineRows.length > 0 && (
        <Card style={{ background: "var(--sorot-unsure)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong>{t("data:quarantineCount", { count: quarantineRows.length })}</strong>
            <Button onClick={handleDownloadQuarantine}>{t("data:downloadQuarantine")}</Button>
          </div>
        </Card>
      )}

      <Card>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", justifyContent: "space-between", marginBottom: "12px" }}>
          <input
            className="sorot-input"
            style={{ maxWidth: "340px" }}
            placeholder={t("data:searchPlaceholder")}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          {activeLabelSet && activeLabelSet.sampleFields.length > 0 && (
            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
              <select
                value={bulkTagId}
                onChange={(e) => setBulkTagId(e.target.value)}
                className="sorot-input"
                style={{ width: "auto" }}
              >
                {activeLabelSet.sampleFields.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
              <input
                value={bulkTagVal}
                onChange={(e) => setBulkTagVal(e.target.value)}
                className="sorot-input"
                style={{ width: "140px" }}
              />
              <Button onClick={() => void handleBulkTag()}>{t("data:applyTag")}</Button>
            </div>
          )}
        </div>

        {filteredItems.length === 0 ? (
          <p>{t("data:tableEmpty")}</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "14px" }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "2px solid var(--sorot-ink)" }}>
                  <th style={{ padding: "8px" }}>{t("data:tableId")}</th>
                  <th style={{ padding: "8px" }}>{t("data:tableText")}</th>
                  <th style={{ padding: "8px" }}>{t("data:tableStatus")}</th>
                  <th style={{ padding: "8px" }}>{t("data:tableTags")}</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.slice(0, 100).map((item) => {
                  const status = deriveItemStatus(
                    revisions.filter((r) => r.itemId === item.id),
                    decisions.filter((d) => d.itemId === item.id)
                  );
                  return (
                    <tr key={item.id} style={{ borderBottom: "1px solid var(--sorot-border)" }}>
                      <td style={{ padding: "8px", fontFamily: "monospace", fontSize: "12px" }}>
                        {item.externalId ?? item.id.slice(-6)}
                      </td>
                      <td style={{ padding: "8px" }}>{String(item.content.text ?? "")}</td>
                      <td style={{ padding: "8px" }}>
                        <Badge>{t(`work:status.${status}`)}</Badge>
                      </td>
                      <td style={{ padding: "8px", fontSize: "12px" }}>
                        {Object.entries(item.datasetTags)
                          .map(([k, v]) => `${k}: ${String(v ?? "")}`)
                          .join(", ")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
