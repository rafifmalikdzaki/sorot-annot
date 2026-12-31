import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  can,
  createId,
  latestSubmitted,
  segmentSpans,
  type AnnotationRevision
} from "@sorot/core";
import { cer, wer } from "@sorot/metrics";
import { formatNumber } from "@sorot/i18n";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { RowThreads } from "../discuss/Discussion";
import { useLabels, useNames, useRows } from "../overview/hooks";
import { ImageCanvas } from "../image/ImageCanvas";
import { AudioStage, VideoStage } from "../media/MediaStages";

function GoldBadge({ itemId }: { itemId: string }) {
  const { t } = useTranslation();
  const { apiBaseUrl, activeProjectId, role } = useAppStore();
  const [gold, setGold] = useState(false);
  useEffect(() => {
    if (!activeProjectId || (role !== "admin" && role !== "organizer" && role !== "reviewer")) return;
    void fetch(`${apiBaseUrl}/api/projects/${activeProjectId}/gold-ids`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : { itemIds: [] }))
      .then((body: { itemIds?: string[] }) => setGold((body.itemIds ?? []).includes(itemId)))
      .catch(() => setGold(false));
  }, [activeProjectId, apiBaseUrl, itemId, role]);
  return gold && role !== "annotator" ? <Badge>{t("review:goldSample")}</Badge> : null;
}

export function ReviewQueue({ startId }: { startId: string | null }) {
  const { t } = useTranslation();
  const {
    activeProjectId,
    revisions,
    templates,
    actorId,
    role,
    locale,
    appendDecision
  } = useAppStore();

  const [selectedItemId, setSelectedItemId] = useState(startId ?? "");
  const [reason, setReason] = useState("");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [checks, setChecks] = useState({ visible: true, important: true, clear: true });
  const [selectedSpan, setSelectedSpan] = useState<{ start: number; end: number } | null>(null);

  const activeTemplate = activeProjectId ? templates[activeProjectId] : undefined;
  const isFreeText = ["write", "caption", "correction", "qa", "transcribe"].includes(
    activeTemplate?.answers[0]?.type ?? ""
  );

  // Rows that need a decision first, then rows still waiting for another person.
  const rows = useRows();
  const labels = useLabels();
  const nameOf = useNames();
  const queue = [...rows.filter((r) => r.state === "decision"), ...rows.filter((r) => r.state === "partial")];
  const at = Math.max(0, queue.findIndex((r) => r.item.id === selectedItemId));
  const currentItem = queue[at]?.item ?? null;

  if (!currentItem || !activeProjectId) {
    return (
      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <h1 style={{ fontSize: "26px" }}>{t("review:title")}</h1>
        <Card>{t("review:queueEmpty")}</Card>
      </div>
    );
  }

  const itemRevs = revisions.filter((r) => r.itemId === currentItem.id);
  const submittedRevs = latestSubmitted(itemRevs);
  const annotatorIds = submittedRevs.map((r) => r.actorId);
  const itemText = typeof currentItem.content.text === "string" ? currentItem.content.text : "";

  const decisionPerm = can(
    { id: actorId, role, projectIds: [activeProjectId] },
    "decision.create",
    { kind: "item", projectId: activeProjectId, annotatorIds }
  );

  const allSpans = submittedRevs.flatMap((r) =>
    r.payload
      .filter((p) => p.type === "span")
      .map((s) => ({ annotatorId: r.actorId, label: s.label, start: s.start, end: s.end }))
  );
  const segments = segmentSpans(itemText, allSpans, annotatorIds);

  const textVersions = submittedRevs
    .map((r) => {
      const tp = r.payload.find((p) => p.type === "text");
      return tp && tp.type === "text" ? { actorId: r.actorId, text: tp.text } : null;
    })
    .filter((x): x is { actorId: string; text: string } => x !== null);

  const handleDecide = async (action: "approve" | "request_revision", chosen: AnnotationRevision | null) => {
    setErrorMsg(null);
    if (!decisionPerm.allowed) {
      setErrorMsg(t("review:selfReviewBlocked"));
      return;
    }
    if (action === "request_revision" && !reason.trim()) {
      setErrorMsg(t("review:commentRequired"));
      return;
    }
    try {
      await appendDecision({
        id: createId(),
        projectId: activeProjectId,
        itemId: currentItem.id,
        reviewerId: actorId,
        segment: null,
        labelId: chosen?.payload.find((p) => p.type === "class" || p.type === "span")?.label ?? null,
        ...(chosen ? { payload: chosen.payload } : {}),
        action,
        reason: reason.trim() || action,
        createdAt: new Date().toISOString()
      });
      setReason("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t("errors:selfReview"));
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <h1 style={{ fontSize: "26px" }}>{t("review:title")}</h1>
      <GoldBadge itemId={currentItem.id} />

      {!decisionPerm.allowed && (
        <Card style={{ background: "var(--sorot-unsure)" }}>{t("review:selfReviewBlocked")}</Card>
      )}
      {errorMsg && (
        <Card style={{ background: "var(--sorot-label-2)" }} role="alert">
          {errorMsg}
        </Card>
      )}

      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
        <Button disabled={at === 0} onClick={() => setSelectedItemId(queue[at - 1]!.item.id)}>
          {t("work:prev")}
        </Button>
        <select
          className="sorot-input"
          style={{ width: "auto", maxWidth: "100%" }}
          aria-label={t("overview:pickRow")}
          value={currentItem.id}
          onChange={(e) => setSelectedItemId(e.target.value)}
        >
          {queue.map((r) => (
            <option key={r.item.id} value={r.item.id}>
              {`${r.item.externalId ?? r.item.id.slice(-6)} · ${t(`overview:state.${r.state}`)}`}
            </option>
          ))}
        </select>
        <Button disabled={at === queue.length - 1} onClick={() => setSelectedItemId(queue[at + 1]!.item.id)}>
          {t("work:next")}
        </Button>
      </div>

      <Card>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "10px", fontSize: "12px" }}>
          <Badge bg="rgba(184,242,138,0.75)">{t("review:inkLegendAgree")}</Badge>
          <span className="sorot-ink-label-conflict" style={{ padding: "2px 8px", borderRadius: "6px" }}>
            {t("review:inkLegendLabel")}
          </span>
          <span className="sorot-ink-boundary-conflict" style={{ padding: "2px 8px", borderRadius: "6px" }}>
            {t("review:inkLegendBoundary")}
          </span>
          <Badge bg="rgba(127,208,255,0.25)">{t("review:inkLegendPartial")}</Badge>
        </div>

        {typeof currentItem.content.image === "string" && (
          <div>
            <h2 style={{ fontSize: "16px" }}>{t("review:sideBySide")}</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px" }}>
              {submittedRevs.map((r, n) => (
                <ImageCanvas
                  key={r.id}
                  src={currentItem.content.image as string}
                  readOnly
                  label=""
                  color="#FFE94D"
                  labels={{ fit: t("work:media.fit"), zoomIn: t("work:media.zoomIn"), zoomOut: t("work:media.zoomOut"), missing: t("work:media.missing") }}
                  boxes={r.payload.flatMap((p) => (p.type === "bbox" ? [{ id: `${r.id}-${p.id}`, x: p.x, y: p.y, w: p.w, h: p.h, label: `A${n + 1}`, color: "#FFE94D" }] : []))}
                />
              ))}
            </div>
          </div>
        )}
        {typeof currentItem.content.audio === "string" && (
          <AudioStage
            src={currentItem.content.audio}
            readOnly
            label=""
            segments={submittedRevs.flatMap((r) => r.payload.flatMap((p) => (p.type === "segment" ? [{ id: p.id, start: p.start, end: p.end, label: p.label ?? "", text: p.text ?? "" }] : [])))}
          />
        )}
        {typeof currentItem.content.video === "string" && (
          <VideoStage
            src={currentItem.content.video}
            readOnly
            label=""
            color="#FFE94D"
            boxes={submittedRevs.flatMap((r) =>
              r.payload.flatMap((p) => (p.type === "track" ? p.keys.map((k) => ({ id: `${p.id}-${k.f}`, label: p.label, color: "#FFE94D", t: k.f / 10, x: k.x, y: k.y, w: k.w, h: k.h })) : []))
            )}
          />
        )}

        <p style={{ fontSize: "20px", lineHeight: 2 }}>
          {segments.map((seg, i) => {
            const cls =
              seg.kind === "label"
                ? "sorot-ink-label-conflict"
                : seg.kind === "boundary"
                  ? "sorot-ink-boundary-conflict"
                  : seg.kind === "agree"
                    ? "sorot-ink-agree"
                    : seg.kind === "partial"
                      ? "sorot-ink-partial"
                      : "";
            return (
              <span
                key={`${seg.start}-${i}`}
                className={cls}
                title={seg.votes.map((v) => `${nameOf(v.annotatorId)}: ${labels.name(v.label)}`).join(" | ")}
                style={{ padding: "2px 1px", borderRadius: "3px", cursor: "pointer" }}
                onClick={() => setSelectedSpan({ start: seg.start, end: seg.end })}
              >
                {seg.text}
              </span>
            );
          })}
        </p>

        {submittedRevs.length > 1 && (
          <ul style={{ listStyle: "none", padding: 0, margin: "12px 0 0", fontSize: "14px" }}>
            {submittedRevs.map((r, i) => (
              <li key={r.id}>
                <strong>{`A${i + 1}`}</strong>{" "}
                {r.payload
                  .flatMap((p) => (p.type === "span" ? [`${p.quote}: ${labels.name(p.label)}`] : p.type === "class" ? [labels.name(p.label)] : []))
                  .join(" · ")}
              </li>
            ))}
          </ul>
        )}

        {textVersions.length > 1 && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px", marginTop: "12px" }}>
            {textVersions.map((v, idx) => (
              <Card key={v.actorId}>
                <strong>{`A${idx + 1}`}</strong>
                <p>{v.text}</p>
              </Card>
            ))}
          </div>
        )}

        {isFreeText && textVersions.length > 0 && (
          <div style={{ marginTop: "14px", borderTop: "1px solid var(--sorot-border)", paddingTop: "12px" }}>
            <h2 style={{ fontSize: "18px", marginBottom: "8px" }}>{t("review:freeTextTitle")}</h2>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px" }}>
              {textVersions.map((v, idx) => {
                const ref = textVersions[0]!.text;
                const c = cer(ref, v.text);
                const w = wer(ref, v.text);
                return (
                  <Card key={v.actorId} style={{ background: "var(--sorot-paper)" }}>
                    <Badge>{`A${idx + 1}`}</Badge>
                    <p style={{ margin: "6px 0" }}>{v.text}</p>
                    <div style={{ fontSize: "12px" }}>
                      {`CER: ${c.defined ? formatNumber(c.value, locale, { maximumFractionDigits: 2 }) : "—"} · WER: ${w.defined ? formatNumber(w.value, locale, { maximumFractionDigits: 2 }) : "—"}`}
                    </div>
                  </Card>
                );
              })}
            </div>
            <div style={{ display: "flex", gap: "12px", marginTop: "10px", flexWrap: "wrap", fontSize: "13px" }}>
              <label>
                <input
                  type="checkbox"
                  checked={checks.visible}
                  onChange={(e) => setChecks({ ...checks, visible: e.target.checked })}
                />{" "}
                {t("review:checklist.visible")}
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={checks.important}
                  onChange={(e) => setChecks({ ...checks, important: e.target.checked })}
                />{" "}
                {t("review:checklist.important")}
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={checks.clear}
                  onChange={(e) => setChecks({ ...checks, clear: e.target.checked })}
                />{" "}
                {t("review:checklist.clear")}
              </label>
            </div>
          </div>
        )}

        <div style={{ marginTop: "14px", display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          <input
            className="sorot-input"
            style={{ maxWidth: "320px" }}
            placeholder={t("review:decisionReason")}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          {submittedRevs.map((r, i) => (
            <Button
              key={r.id}
              variant="primary"
              disabled={!decisionPerm.allowed}
              onClick={() => void handleDecide("approve", r)}
            >
              {submittedRevs.length === 1 ? t("review:decideApprove") : t("review:decideApproveOne", { name: `A${i + 1}` })}
            </Button>
          ))}
          <Button
            disabled={!decisionPerm.allowed}
            onClick={() => void handleDecide("request_revision", null)}
          >
            {t("review:decideRevision")}
          </Button>
        </div>
      </Card>

      <Card>
        <h2 style={{ fontSize: "17px", marginBottom: "8px" }}>{t("review:history")}</h2>
        <div style={{ display: "flex", flexDirection: "column", gap: "6px", fontSize: "13px" }}>
          {itemRevs.map((r, i) => (
            <div key={r.id} style={{ borderBottom: "1px solid var(--sorot-border)", paddingBottom: "4px" }}>
              <strong>{`v${i + 1}`}</strong> ({r.kind}) · {nameOf(r.actorId)} · L{r.labelSetVersion}/G{r.guidelineVersion}
            </div>
          ))}
        </div>
      </Card>

        <RowThreads key={currentItem.id} itemId={currentItem.id} text={itemText} range={selectedSpan} />
    </div>
  );
}
