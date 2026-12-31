import { useTranslation } from "react-i18next";
import { toCodePoints, type AnswerPayload } from "@sorot/core";
import { Badge, Button, Card } from "../../ui/primitives";
import { formatTime } from "../auth/LoginAndActivity";
import { RowThreads } from "../discuss/Discussion";
import { useAppStore } from "../../app/store";
import { useLabels, useNames, useTags } from "./hooks";

function GoldButton({ itemId, answer }: { itemId: string; answer: readonly AnswerPayload[] }) {
  const { t } = useTranslation();
  const { role, store, apiBaseUrl, activeProjectId } = useAppStore();
  if (!store.capabilities.auth || (role !== "admin" && role !== "organizer") || !activeProjectId || answer.length === 0) return null;
  return (
    <Button
      onClick={() =>
        void fetch(`${apiBaseUrl}/api/projects/${activeProjectId}/gold`, {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ itemId, answer })
        })
      }
    >
      {t("overview:useAsGold")}
    </Button>
  );
}
import type { Row, RowState } from "./rows";

export const STATE_COLOR: Record<RowState, string> = {
  done: "var(--sorot-label-1)",
  decision: "var(--sorot-unsure)",
  partial: "var(--sorot-label-3)",
  open: "var(--sorot-border)"
};

/** Text with its highlights, for reading only. Where highlights overlap, the shortest one shows. */
export function MarkedText({ text, answer, limit = Infinity }: { text: string; answer: readonly AnswerPayload[]; limit?: number }) {
  const labels = useLabels();
  const all = toCodePoints(text);
  const chars = all.slice(0, limit);
  const spans = answer.filter((p) => p.type === "span").sort((a, b) => a.end - a.start - (b.end - b.start));
  const edges = [...new Set([0, chars.length, ...spans.flatMap((s) => [s.start, s.end])])].filter((n) => n <= chars.length).sort((a, b) => a - b);
  return (
    <>
      {edges.slice(0, -1).map((start, i) => {
        const part = chars.slice(start, edges[i + 1]).join("");
        const span = spans.find((s) => s.start <= start && start < s.end);
        if (!span) return <span key={start}>{part}</span>;
        return (
          <mark key={start} title={labels.name(span.label)} className="sorot-read-mark" style={{ background: labels.color(span.label) }}>
            {part}
          </mark>
        );
      })}
      {all.length > chars.length && "…"}
    </>
  );
}

function AnswerSummary({ answer }: { answer: readonly AnswerPayload[] }) {
  const { t } = useTranslation();
  const labels = useLabels();
  const shown = answer.filter((p) => p.type !== "sample_tags");
  if (shown.length === 0) return <p>{t("overview:emptyAnswer")}</p>;
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", overflowWrap: "anywhere" }}>
      {shown.map((p, i) => {
        if (p.type === "text") return <p key={i} style={{ width: "100%" }}>{p.text}</p>;
        if (p.type === "qa") {
          return (
            <p key={i} style={{ width: "100%" }}>
              <strong>{p.question}</strong> {p.unanswerable ? t("work:unanswerable") : p.answer}
            </p>
          );
        }
        if (p.type === "scale") return <Badge key={i}>{`${p.name}: ${p.value}`}</Badge>;
        if ("label" in p && typeof p.label === "string") {
          const name = labels.name(p.label);
          return (
            <Badge key={i} bg={labels.color(p.label)}>
              {p.type === "span" ? `${p.quote}: ${name}` : name}
            </Badge>
          );
        }
        return <Badge key={i}>{p.type}</Badge>;
      })}
    </div>
  );
}

/** Everything known about one row: the text, what each person answered, the decisions and the comments. */
export function RowPanel({ row, onClose, onReview }: { row: Row; onClose: () => void; onReview: (itemId: string) => void }) {
  const { t } = useTranslation();
  const nameOf = useNames();
  const tags = Object.entries(useTags()(row));
  return (
    <Card className="sorot-row-panel">
      <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", alignItems: "center", marginBottom: "8px" }}>
        <h2 style={{ fontSize: "18px" }}>{t("overview:rowDetail")}</h2>
        <Button onClick={onClose}>{t("common:close")}</Button>
        <GoldButton itemId={row.item.id} answer={row.answer} />
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
        <p style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", fontSize: "13px", overflowWrap: "anywhere" }}>
          <Badge bg={STATE_COLOR[row.state]}>{t(`overview:state.${row.state}`)}</Badge>
          {row.item.externalId ?? row.item.id.slice(-6)}
        </p>
        <p style={{ fontSize: "17px", lineHeight: 1.7, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          <MarkedText text={row.text} answer={row.answer} />
        </p>
        {tags.length > 0 && <p className="sorot-muted">{tags.map(([k, v]) => `${k}: ${String(v)}`).join(" · ")}</p>}
        {row.submitted.length === 0 && <p>{t("overview:noAnswers")}</p>}
        {row.submitted.map((r) => (
          <div key={r.id} className="sorot-row-answer">
            <p>
              <strong>{nameOf(r.actorId)}</strong> · {formatTime(r.createdAt)}
            </p>
            {r.flags.length > 0 && <p>{r.flags.map((f) => t(`overview:flag.${f}`)).join(", ")}</p>}
            <AnswerSummary answer={r.payload} />
          </div>
        ))}
        {row.decisions.map((d) => (
          <div key={d.id} className="sorot-row-answer">
            <p>
              <strong>{nameOf(d.reviewerId)}</strong> · {formatTime(d.createdAt)}
            </p>
            <p>{t(d.action === "request_revision" ? "overview:kind.request_revision" : "overview:kind.approve")}</p>
            {d.payload && <AnswerSummary answer={d.payload} />}
            {d.reason && d.reason !== d.action && <p>“{d.reason}”</p>}
          </div>
        ))}
        <RowThreads itemId={row.item.id} text={row.text} />
        {(row.state === "decision" || row.state === "partial") && (
          <Button variant="ink" onClick={() => onReview(row.item.id)}>
            {t("overview:decideRow")}
          </Button>
        )}
      </div>
    </Card>
  );
}
