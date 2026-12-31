import { useState } from "react";
import { useTranslation } from "react-i18next";
import { createId, type Item, type TagValue } from "@sorot/core";
import { importSorotJson } from "@sorot/format";
import { applySchema, inferSchema, type InferredRole, type RawRow, type SchemaInferenceResult } from "@sorot/schema";
import { createHuggingFaceSource, createLocalBytesSource } from "@sorot/sources";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { Tabs } from "../../ui/Tabs";
import { RowsBrowser } from "./RowsBrowser";
import { itemFromMedia, uploadMedia } from "../media/upload";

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
    quarantineRows,
    actorId,
    itemTotal,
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
  const [hfRevision, setHfRevision] = useState("main");
  const [mergeNotice, setMergeNotice] = useState<string | null>(null);
  const [picked, setPicked] = useState<"rows" | "add" | null>(null);
  const tab = picked ?? (items.length > 0 ? "rows" : "add");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [mediaNote, setMediaNote] = useState<string | null>(null);
  const online = useAppStore((s) => s.store.capabilities.auth);
  const template = useAppStore((s) => (activeProjectId ? s.templates[activeProjectId] : undefined));
  const wantsMedia = (template?.content ?? []).some((c) => ["image", "audio", "video", "pdf", "volume", "signal"].includes(c));

  const [large, setLarge] = useState<{ sourceId: string; rowCount: number; columns: string[]; preview: Array<Record<string, unknown>> } | null>(null);
  const [textColumn, setTextColumn] = useState("");
  const [bucketKey, setBucketKey] = useState("");
  const [sourceNote, setSourceNote] = useState<string | null>(null);

  const registerLarge = async (sourceId: string, kind: "local_file" | "huggingface" | "url_s3", ref: string, revision: string, column: string) => {
    if (!activeProjectId) return;
    const res = await fetch(`/api/projects/${activeProjectId}/sources`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceId, kind, ref, revision, columnsMap: { text: column } })
    });
    if (!res.ok) throw new Error("register");
    const registered = (await res.json()) as { jobId?: string; rowCount?: number };
    if (registered.jobId) {
      let done = false;
      for (let i = 0; i < 500; i += 1) {
        const status = await fetch(`/api/jobs/${registered.jobId}`, { credentials: "include" });
        if (!status.ok) break;
        const progress = (await status.json()) as { status: string };
        if (progress.status === "done") {
          done = true;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      if (!done) setSourceNote(t("data:searchBuilding"));
    }
    setSourceNote(t("data:largeReady", { count: registered.rowCount ?? large?.rowCount ?? 0 }));
    setLarge(null);
    await useAppStore.getState().selectProject(activeProjectId);
  };

  const handleLocalUpload = async (file: File) => {
    setErrorMsg(null);
    setMergeNotice(null);
    setSourceNote(null);
    try {
      if (online && activeProjectId && file.name.endsWith(".parquet")) {
        const uploaded = await fetch(`/api/projects/${activeProjectId}/sources/upload`, {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/vnd.apache.parquet" },
          body: file
        });
        if (!uploaded.ok) throw new Error("upload");
        const probe = (await uploaded.json()) as {
          sourceId: string;
          rowCount: number;
          columns: string[];
          preview: Array<Record<string, unknown>>;
          copyIntoDatabase: boolean;
        };
        if (!probe.copyIntoDatabase) {
          setLarge(probe);
          setTextColumn(probe.columns.includes("text") ? "text" : (probe.columns[0] ?? ""));
          return;
        }
      }
      const buf = new Uint8Array(await file.arrayBuffer());
      const src = createLocalBytesSource(file.name, buf);
      const desc = await src.describe();
      const total = desc.rowCount ?? 0;
      const rows: RawRow[] = [];
      if (total > 0) {
        for (let offset = 0; offset < total; offset += 1000) {
          rows.push(...(await src.rows(offset, Math.min(1000, total - offset))));
        }
      } else {
        for (let offset = 0; offset < 1_000_000; offset += 1000) {
          const chunk = await src.rows(offset, 1000);
          rows.push(...chunk);
          if (chunk.length < 1000) break;
        }
      }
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
        threads: res.bundle.threads,
        labelSetVersions: res.bundle.labelSetVersions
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
      setHfRevision(desc.revision ?? "main");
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
    setPicked("rows");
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

  const tagRows = async (rows: Item[], fieldId: string, value: TagValue) => {
    if (!activeProjectId) return;
    for (const item of rows) {
      await appendSampleFieldRevision({
        id: createId(),
        projectId: activeProjectId,
        itemId: item.id,
        fieldId,
        actorId,
        value,
        createdAt: new Date().toISOString()
      });
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <Tabs
        label={t("data:title")}
        value={tab}
        onChange={setPicked}
        tabs={[
          { key: "rows" as const, name: t("overview:rowsTab") },
          { key: "add" as const, name: t("overview:addData") }
        ]}
      />
      <h1 style={{ fontSize: "26px" }}>{t("overview:dataTitle")}</h1>

      {errorMsg && (
        <Card style={{ background: "var(--sorot-label-2)" }} role="alert">
          {errorMsg}
        </Card>
      )}
      {mergeNotice && (
        <Card style={{ background: "var(--sorot-label-1)" }}>{mergeNotice}</Card>
      )}
      {mediaNote && <p style={{ fontSize: "13px" }}>{mediaNote}</p>}

      {tab === "add" && wantsMedia && activeProjectId && (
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
                    try {
                      added.push(itemFromMedia(activeProjectId, await uploadMedia(file, activeProjectId, online)));
                    } catch (err) {
                      const code = err instanceof Error ? err.message : "";
                      setErrorMsg(t(code === "files_not_configured" ? "data:mediaNoStore" : code === "too_large" ? "data:mediaTooBig" : "data:mediaBad"));
                    }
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
        </Card>
      )}

      {tab === "add" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 260px), 1fr))", gap: "14px" }}>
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
            {online && (
              <Button
                onClick={() => {
                  if (!activeProjectId || !hfDataset.trim()) return;
                  void fetch(`/api/projects/${activeProjectId}/sources`, {
                    method: "POST",
                    credentials: "include",
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify({
                      kind: "huggingface",
                      ref: hfDataset.trim(),
                      revision: hfRevision || "main",
                      split: hfSplit.trim() || "train",
                      columnsMap: { text: textColumn || inferred?.columns.find((c) => c.role === "main_text")?.column || "text" }
                    })
                  }).then(async (res) => {
                    if (!res.ok) throw new Error("hf");
                    const body = (await res.json()) as { rowCount: number; jobId?: string };
                    let done = false;
                    if (body.jobId) {
                      for (let i = 0; i < 500; i += 1) {
                        const status = await fetch(`/api/jobs/${body.jobId}`, { credentials: "include" });
                        if (!status.ok) break;
                        const progress = (await status.json()) as { status: string };
                        if (progress.status === "done") {
                          done = true;
                          break;
                        }
                        await new Promise((resolve) => setTimeout(resolve, 400));
                      }
                    }
                    setSourceNote(t(done || !body.jobId ? "data:largeReady" : "data:searchBuilding", { count: body.rowCount }));
                    await useAppStore.getState().selectProject(activeProjectId);
                  }).catch(() => setErrorMsg(t("errors:unsupportedFile")));
                }}
              >
                {t("data:hfKeep")}
              </Button>
            )}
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

        {online && (
          <Card>
            <h2 style={{ fontSize: "17px", marginBottom: "6px" }}>{t("data:bucketTitle")}</h2>
            <p style={{ fontSize: "13px", marginBottom: "10px" }}>{t("data:bucketHint")}</p>
            <input
              className="sorot-input"
              value={bucketKey}
              onChange={(e) => setBucketKey(e.target.value)}
              aria-label={t("data:bucketTitle")}
            />
            <Button
              onClick={() => {
                if (!activeProjectId || !bucketKey.trim()) return;
                void fetch(`/api/projects/${activeProjectId}/sources`, {
                  method: "POST",
                  credentials: "include",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({
                    kind: "url_s3",
                    ref: bucketKey.trim(),
                    revision: "1",
                    columnsMap: { text: textColumn || "text" }
                  })
                }).then(async (res) => {
                  if (!res.ok) throw new Error("bucket");
                  const body = (await res.json()) as { rowCount: number };
                  setSourceNote(t("data:largeReady", { count: body.rowCount }));
                }).catch(() => setErrorMsg(t("errors:unsupportedFile")));
              }}
            >
              {t("data:bucketRegister")}
            </Button>
            <input
              type="file"
              accept=".parquet"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleLocalUpload(f);
              }}
            />
          </Card>
        )}
      </div>
      )}

      {large && (
        <Card>
          <h2 style={{ fontSize: "17px" }}>{t("data:largeTitle", { count: large.rowCount })}</h2>
          <p>{t("data:largeHint")}</p>
          <label>
            {t("data:textColumn")}
            <select className="sorot-input" value={textColumn} onChange={(e) => setTextColumn(e.target.value)}>
              {large.columns.map((column) => (
                <option key={column} value={column}>{column}</option>
              ))}
            </select>
          </label>
          <Button variant="primary" onClick={() => void registerLarge(large.sourceId, "local_file", "upload.parquet", "1", textColumn).catch(() => setErrorMsg(t("errors:unsupportedFile")))}>
            {t("data:largeStart")}
          </Button>
        </Card>
      )}
      {sourceNote && <Card>{sourceNote}</Card>}

      {tab === "add" && inferred && pendingRows && (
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
                            {t(`data:role.${r}`)}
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

      {tab === "add" && quarantineRows.length > 0 && (
        <Card style={{ background: "var(--sorot-unsure)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong>{t("data:quarantineCount", { count: quarantineRows.length })}</strong>
            <Button onClick={handleDownloadQuarantine}>{t("data:downloadQuarantine")}</Button>
          </div>
        </Card>
      )}

      {tab === "rows" && (items.length > 0 || itemTotal > 0 ? <RowsBrowser key={activeProjectId} onTag={tagRows} /> : <Card>{t("data:tableEmpty")}</Card>)}
    </div>
  );
}
