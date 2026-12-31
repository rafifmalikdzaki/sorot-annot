import { useTranslation } from "react-i18next";
import { BENIGN_LABEL, buildMaskedText, entitiesKey, needsPiiComment, type Item, type PiiAnswer } from "@sorot/core";
import { Badge, Button, Card } from "../../ui/primitives";
import { itemEntities, itemText } from "./api";
import { PiiSentence } from "./PiiSentence";
import type { TextRange } from "./spans";
import { usePiiMarks, type PiiMarks } from "./usePiiMarks";

interface Notes {
  /** Commented parts of the sentence, with the number of their thread. */
  notes?: ReadonlyArray<TextRange & { n: number }>;
  onComment?: (range: TextRange) => void;
}

export function PiiEditor({ item, value, onChange, ...rest }: Notes & { item: Item; value: PiiAnswer; onChange: (next: PiiAnswer) => void }) {
  return <PiiEditorView marks={usePiiMarks({ item, value, onChange })} {...rest} />;
}

/** The Simple screen: one step at a time, with everything in words. */
export function PiiEditorView({ marks, notes = [], onComment }: Notes & { marks: PiiMarks }) {
  const { t } = useTranslation();
  const {
    addLabel, changed, chars, close, colors, current, entities, found, item, labelError, labels, move, newName, openMark, pending,
    pickLabel, query, removeMark, reset, selected, setAction, setQuery, text
  } = marks;
  const hints = (item.content.hard_negatives as Array<{ value: string; kind: string }> | undefined) ?? [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", flexWrap: "wrap", marginBottom: "8px" }}>
          <p style={{ fontSize: "14px" }}>{t("verify:selectHint")}</p>
          {changed && (
            <Button onClick={reset}>{t("verify:reset")}</Button>
          )}
        </div>
        <PiiSentence marks={marks} notes={notes} />
        {entities.length > 0 && (
          <div role="group" aria-label={t("verify:marks")} style={{ display: "flex", gap: "6px", flexWrap: "wrap", marginTop: "10px" }}>
            {entities.map((e, index) => (
              <button
                key={e.start}
                type="button"
                className="sorot-pii-label"
                aria-pressed={selected === index}
                style={{ background: colors.get(e.label) ?? "var(--sorot-active)", borderStyle: e.action === "retain" ? "dashed" : "solid" }}
                onClick={() => openMark(index)}
              >
                {`${e.text} · ${e.label} · ${t(`verify:${e.action}`)}`}
              </button>
            ))}
          </div>
        )}
        {hints.length > 0 && (
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center", marginTop: "10px", fontSize: "13px" }}>
            <span>{t("verify:hints")}</span>
            {hints.map((h, i) => (
              <Badge key={i}>{`${h.value} (${h.kind})`}</Badge>
            ))}
          </div>
        )}
      </Card>

      {(pending || current) && (
        <Card style={{ background: "var(--sorot-paper)" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", alignItems: "center", marginBottom: "10px" }}>
            <strong style={{ overflowWrap: "anywhere" }}>
              {pending
                ? t("verify:newMark", { text: chars.slice(pending.start, pending.end).join("") })
                : t("verify:editMark", { text: current!.text })}
            </strong>
            <span style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              {onComment && (
                <Button
                  onClick={() => {
                    const { start, end } = (pending ?? current)!;
                    close();
                    onComment({ start, end });
                  }}
                >
                  {t("discuss:commentPart")}
                </Button>
              )}
              <Button onClick={close}>{t("verify:close")}</Button>
            </span>
          </div>
          {current && !pending && (
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "10px" }}>
              {current.label !== BENIGN_LABEL && (["mask", "retain"] as const).map((action) => (
                <Button
                  key={action}
                  variant={current.action === action ? "primary" : "default"}
                  aria-pressed={current.action === action}
                  onClick={() => setAction(action)}
                >
                  {t(`verify:${action}`)}
                </Button>
              ))}
              {(["start", "end"] as const).map((edge) => (
                <span key={edge} style={{ display: "inline-flex", gap: "4px", alignItems: "center", fontSize: "13px" }}>
                  {t(`verify:${edge}`)}
                  <Button aria-label={t(`verify:${edge}Back`)} onClick={() => move(edge, -1)}>
                    ←
                  </Button>
                  <Button aria-label={t(`verify:${edge}Forward`)} onClick={() => move(edge, 1)}>
                    →
                  </Button>
                </span>
              ))}
              <Button onClick={removeMark}>{t("verify:remove")}</Button>
            </div>
          )}
          {(pending || current?.label !== BENIGN_LABEL) && (
            <div style={{ display: "flex", gap: "10px", alignItems: "center", flexWrap: "wrap", marginBottom: "10px" }}>
              <Button onClick={() => pickLabel(BENIGN_LABEL)}>{t("verify:benign")}</Button>
              <span style={{ fontSize: "13px" }}>{t("verify:benignHint")}</span>
            </div>
          )}
          <input
            className="sorot-input"
            autoFocus={pending !== null}
            placeholder={t("verify:findLabel")}
            aria-label={t("verify:findLabel")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              const pick = newName === BENIGN_LABEL ? BENIGN_LABEL : found[0]?.name;
              if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && pick && query.trim()) {
                e.preventDefault();
                pickLabel(pick);
              }
              if (e.key === "Escape") close();
            }}
          />
          <p style={{ fontSize: "13px", marginTop: "8px" }}>{t("verify:labelCount", { shown: found.length, total: labels.length })}</p>
          <div className="sorot-label-list" role="group" aria-label={t("verify:labels")}>
            {found.map((l) => (
              <button
                key={l.id}
                type="button"
                className="sorot-pii-label"
                aria-pressed={!pending && current?.label === l.name}
                style={{ background: l.color }}
                onClick={() => pickLabel(l.name)}
              >
                {l.name}
              </button>
            ))}
            {found.length === 0 && <span style={{ fontSize: "14px" }}>{t("verify:noLabel")}</span>}
          </div>
          {newName && newName !== BENIGN_LABEL && !labels.some((l) => l.name === newName) && (
            <div style={{ marginTop: "10px" }}>
              <Button onClick={() => void addLabel()}>{t("verify:addLabel", { name: newName })}</Button>
            </div>
          )}
          {labelError && <p role="alert" style={{ marginTop: "8px", fontWeight: 600 }}>{labelError}</p>}
        </Card>
      )}

      <Card style={{ background: "var(--sorot-paper)" }}>
        <h2 style={{ fontSize: "15px", marginBottom: "6px" }}>{t("verify:preview")}</h2>
        <p data-testid="pii-preview" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {buildMaskedText(text, entities)}
        </p>
      </Card>
    </div>
  );
}
function YesNo({
  legend,
  value,
  onChange,
  locked
}: {
  legend: string;
  value: boolean | null;
  onChange: (v: boolean) => void;
  locked?: string | undefined;
}) {
  const { t } = useTranslation();
  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
      <legend style={{ fontWeight: 600, marginBottom: "6px" }}>{legend}</legend>
      {locked ? (
        <p style={{ fontSize: "14px" }}>{locked}</p>
      ) : (
        <div style={{ display: "flex", gap: "8px" }}>
          {([true, false] as const).map((v) => (
            <Button
              key={String(v)}
              variant={value === v ? "primary" : "default"}
              aria-pressed={value === v}
              onClick={() => onChange(v)}
            >
              {t(v ? "verify:yes" : "verify:no")}
            </Button>
          ))}
        </div>
      )}
    </fieldset>
  );
}

export function PiiQuestions({
  item,
  value,
  onChange
}: {
  item: Item;
  value: PiiAnswer;
  onChange: (next: PiiAnswer) => void;
}) {
  const { t } = useTranslation();
  const changed = entitiesKey(itemEntities(item)) !== entitiesKey(value.entities);
  const needsComment = needsPiiComment(itemEntities(item), { ...value, comment: "" });
  const text = itemText(item);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <YesNo
        legend={t("verify:maskQuestion")}
        value={value.maskOk}
        locked={changed ? t("verify:maskChanged") : undefined}
        onChange={(maskOk) => onChange({ ...value, maskOk })}
      />
      <YesNo
        legend={t("verify:sentenceQuestion")}
        value={value.sentenceOk}
        onChange={(sentenceOk) => onChange({ ...value, sentenceOk, sentenceFix: sentenceOk ? "" : value.sentenceFix })}
      />
      {value.sentenceOk === false && (
        <label style={{ fontWeight: 600 }}>
          {t("verify:sentenceFix")}
          <textarea
            className="sorot-input"
            rows={Math.min(12, Math.max(4, Math.ceil(text.length / 45)))}
            maxLength={20000}
            style={{ marginTop: "6px", fontWeight: 400 }}
            value={value.sentenceFix || text}
            onChange={(e) => onChange({ ...value, sentenceFix: e.target.value === text ? "" : e.target.value })}
          />
          <span style={{ display: "block", fontSize: "13px", fontWeight: 400 }}>{t("verify:sentenceFixHint")}</span>
        </label>
      )}
      <label style={{ fontWeight: 600 }}>
        {t(needsComment ? "verify:commentNeeded" : "verify:comment")}
        <textarea
          className="sorot-input"
          rows={3}
          maxLength={4000}
          style={{ marginTop: "6px", fontWeight: 400 }}
          value={value.comment}
          onChange={(e) => onChange({ ...value, comment: e.target.value })}
        />
      </label>
    </div>
  );
}
