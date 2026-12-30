import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { BENIGN_LABEL, entitiesKey, toCodePoints, type PiiAnswer, type PiiEntity } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { formatTime } from "../auth/LoginAndActivity";
import { STATE_COLOR, type RowDetail } from "./api";
import { useLoaded } from "./useLoaded";

export function useLabelColors(): Map<string, string> {
  const labelSets = useAppStore((s) => s.labelSets);
  return useMemo(
    () => new Map([...(labelSets[labelSets.length - 1]?.labels ?? []).map((l) => [l.name, l.color] as const), [BENIGN_LABEL, "var(--sorot-border)"] as const]),
    [labelSets]
  );
}

/** A sentence with its marks, for reading only. */
export function MarkedText({ text, entities, colors, cut }: { text: string; entities: readonly PiiEntity[]; colors: Map<string, string>; cut?: boolean }) {
  const chars = toCodePoints(text);
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const e of entities) {
    if (e.start > at) parts.push(chars.slice(at, e.start).join(""));
    parts.push(
      <mark
        key={e.start}
        title={e.label}
        className={e.action === "retain" ? "sorot-read-mark sorot-read-keep" : "sorot-read-mark"}
        style={{ background: colors.get(e.label) ?? "var(--sorot-active)" }}
      >
        {chars.slice(e.start, e.end).join("")}
      </mark>
    );
    at = e.end;
  }
  parts.push(chars.slice(at).join(""));
  return (
    <>
      {parts}
      {cut && "…"}
    </>
  );
}

export function Diff({ original, answer }: { original: readonly PiiEntity[]; answer: PiiAnswer }) {
  const { t } = useTranslation();
  const before = new Set(original.map((e) => entitiesKey([e])));
  const after = new Set(answer.entities.map((e) => entitiesKey([e])));
  const added = answer.entities.filter((e) => !before.has(entitiesKey([e])));
  const dropped = original.filter((e) => !after.has(entitiesKey([e])));
  if (added.length + dropped.length === 0) return null;
  return (
    <span style={{ display: "flex", flexWrap: "wrap", gap: "4px", overflowWrap: "anywhere" }}>
      {dropped.map((e) => (
        <Badge key={`-${e.start}`} bg="var(--sorot-label-2)">{`− ${e.text}: ${e.label} (${t(`verify:${e.action}`)})`}</Badge>
      ))}
      {added.map((e) => (
        <Badge key={`+${e.start}`} bg="var(--sorot-label-1)">{`+ ${e.text}: ${e.label} (${t(`verify:${e.action}`)})`}</Badge>
      ))}
    </span>
  );
}

/** Everything known about one row: the text, what each person answered, and the decision. */
export function RowPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const colors = useLabelColors();
  const { data, failed } = useLoaded<RowDetail>(`/items/${id}`);
  return (
    <Card className="sorot-row-panel">
      <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", alignItems: "center", marginBottom: "8px" }}>
        <h2 style={{ fontSize: "18px" }}>{t("verify:rowDetail")}</h2>
        <Button onClick={onClose}>{t("verify:close")}</Button>
      </div>
      {!data ? (
        <p>{t(failed ? "verify:loadFailed" : "verify:loading")}</p>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <p style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", fontSize: "13px", overflowWrap: "anywhere" }}>
            <Badge bg={STATE_COLOR[data.state]}>{t(`verify:${data.state}`)}</Badge>
            {data.split} · {data.externalId}
          </p>
          <p style={{ fontSize: "17px", lineHeight: 1.7, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            <MarkedText text={data.text} entities={data.original} colors={colors} />
          </p>
          {data.original.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: "4px" }}>
              {data.original.map((e) => (
                <Badge key={e.start} bg={colors.get(e.label) ?? "var(--sorot-active)"}>
                  {e.label}
                </Badge>
              ))}
            </div>
          )}
          {data.blind && <p style={{ fontWeight: 600 }}>{t("verify:blindRow")}</p>}
          {!data.blind && data.answers.length === 0 && <p>{t("verify:noAnswers")}</p>}
          {data.answers.map((a) => (
            <div key={a.id} className="sorot-row-answer">
              <p>
                <strong>{a.who}</strong> · {formatTime(a.at)}
              </p>
              <p style={{ fontSize: "14px" }}>
                {t("verify:maskQuestion")} <strong>{t(a.answer.maskOk ? "verify:yes" : "verify:no")}</strong>
                <br />
                {t("verify:sentenceQuestion")} <strong>{t(a.answer.sentenceOk ? "verify:yes" : "verify:no")}</strong>
              </p>
              <Diff original={data.original} answer={a.answer} />
              {a.answer.sentenceFix && <p>{t("verify:proposed", { text: a.answer.sentenceFix })}</p>}
              {a.answer.comment && <p>“{a.answer.comment}”</p>}
            </div>
          ))}
          {data.decision && (
            <div className="sorot-row-answer">
              <p>
                <strong>{data.decision.who}</strong> · {formatTime(data.decision.at)}
              </p>
              <p>{t(`verify:what.${data.decision.action}`)}</p>
              {data.decision.answer && <Diff original={data.original} answer={data.decision.answer} />}
              {data.decision.reason && <p>“{data.decision.reason}”</p>}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
