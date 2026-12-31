import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { BENIGN_LABEL, entitiesKey, toCodePoints, type PiiAnswer, type PiiEntity, type SampleField, type TagValue } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { formatTime } from "../auth/LoginAndActivity";
import { STATE_COLOR, errorKey, verifyCall, type RowDetail, type ThreadView } from "./api";
import { RowThreads } from "./Discussion";
import { RowTags, TagInput, reviewerFields, tagText } from "./Tags";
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
        className={`${e.action === "retain" ? "sorot-read-mark sorot-read-keep" : "sorot-read-mark"} sorot-on-label`}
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

/** One organizer tag. Saves when asked, so typing does not store every letter. */
function OrganizerTag({ itemId, field, value, onSaved }: { itemId: string; field: SampleField; value: TagValue; onSaved: () => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<TagValue>(value);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setError(null);
    try {
      await verifyCall("/tags", { itemIds: [itemId], fieldId: field.id, value: draft });
      onSaved();
    } catch (err) {
      setError(t(errorKey(err)));
    }
  };
  return (
    <div>
      <TagInput field={field} value={draft} onChange={setDraft} />
      {JSON.stringify(draft) !== JSON.stringify(value) && (
        <div style={{ marginTop: "6px" }}>
          <Button onClick={() => void save()}>{t("tags:saveValue")}</Button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

/** Everything known about one row: the text, what each person answered, and the decision. */
export function RowPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  const colors = useLabelColors();
  const { data, failed, reload } = useLoaded<RowDetail>(`/items/${id}`);
  const talk = useLoaded<{ blind: boolean; threads: ThreadView[] }>(`/items/${id}/threads`);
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
          <RowTags fields={data.fields.filter((f) => f.filledBy === "dataset")} tags={data.tags} />
          {data.fields.filter((f) => f.filledBy === "organizer").map((f) => (
            <OrganizerTag key={`${f.id}:${JSON.stringify(data.tags[f.id] ?? null)}`} itemId={id} field={f} value={data.tags[f.id] ?? null} onSaved={() => void reload()} />
          ))}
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
              {reviewerFields(data.fields).filter((f) => a.answer.tags?.[f.id]).map((f) => (
                <p key={f.id} style={{ fontSize: "14px" }}>
                  {f.name}: <strong>{tagText(f, a.answer.tags![f.id]!)}</strong>
                </p>
              ))}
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
          <RowThreads itemId={id} text={data.text} list={talk.data} range={null} onRange={() => undefined} onChanged={() => void talk.reload()} />
        </div>
      )}
    </Card>
  );
}
