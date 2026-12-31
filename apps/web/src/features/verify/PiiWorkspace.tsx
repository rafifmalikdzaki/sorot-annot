import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BENIGN_LABEL, buildMaskedText } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Badge, Button } from "../../ui/primitives";
import { LabelPalette, useLabelOrder } from "../labeling/LabelPalette";
import { Shortcuts, isTyping } from "../labeling/Shortcuts";
import { PiiSentence } from "./PiiSentence";
import type { TextRange } from "./spans";
import type { useAnswerHistory } from "./useAnswerHistory";
import type { PiiMarks } from "./usePiiMarks";

type History = ReturnType<typeof useAnswerHistory>;

const KEYS = [
  ["1-9", "label"],
  ["/", "find"],
  ["B", "benign"],
  ["← →", "marks"],
  ["[ ]", "end"],
  ["Shift [ ]", "start"],
  ["M", "mask"],
  ["Delete", "remove"],
  ["Ctrl Z", "undo"],
  ["Ctrl Shift Z", "redo"],
  ["J K", "rows"],
  ["Y", "allGood"],
  ["Ctrl Enter", "submit"],
  ["Esc", "stop"]
] as const;

/** The sentence with its tools above it. */
export function PiiCanvas({
  marks,
  notes,
  history,
  armed,
  status
}: {
  marks: PiiMarks;
  notes: ReadonlyArray<TextRange & { n: number }>;
  history: History;
  armed: string | null;
  status: string | null;
}) {
  const { t } = useTranslation();
  const [help, setHelp] = useState(false);
  const hints = (marks.item.content.hard_negatives as Array<{ value: string; kind: string }> | undefined) ?? [];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "?" && !isTyping(e.target)) setHelp((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const undo = () => {
    marks.close();
    history.undo();
  };
  const redo = () => {
    marks.close();
    history.redo();
  };
  return (
    <>
      <div role="toolbar" aria-label={t("work:adv.tools")} className="sorot-toolbar">
        <Button disabled={!history.canUndo} onClick={undo}>{t("work:adv.undo")}</Button>
        <Button disabled={!history.canRedo} onClick={redo}>{t("work:adv.redo")}</Button>
        {marks.changed && <Button onClick={marks.reset}>{t("verify:reset")}</Button>}
        <span className="sorot-toolbar-note" data-testid="armed-label">
          {armed ? t("work:adv.armed", { name: armed }) : t("work:adv.notArmed")}
        </span>
        <span aria-live="polite" data-testid="save-state" className="sorot-toolbar-end">{status}</span>
        <Button onClick={() => setHelp(true)}>{t("work:adv.shortcuts")}</Button>
      </div>
      <div className="sorot-canvas-text">
        <PiiSentence marks={marks} notes={notes} />
        {hints.length > 0 && (
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap", alignItems: "center", marginTop: "12px", fontSize: "13px" }}>
            <span>{t("verify:hints")}</span>
            {hints.map((h, i) => (
              <Badge key={i}>{`${h.value} (${h.kind})`}</Badge>
            ))}
          </div>
        )}
      </div>
      <div className="sorot-pane-block">
        <h2>{t("verify:preview")}</h2>
        <p data-testid="pii-preview" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{buildMaskedText(marks.text, marks.entities)}</p>
      </div>
      <Shortcuts open={help} keys={KEYS} onClose={() => setHelp(false)} />
    </>
  );
}

/** Labels, the picked mark and the list of marks, with a key for each action. */
export function PiiTools({
  marks,
  history,
  armed,
  onArm,
  onComment,
  onStep
}: {
  marks: PiiMarks;
  history: History;
  armed: string | null;
  onArm: (label: string | null) => void;
  onComment: (range: TextRange) => void;
  onStep: (by: 1 | -1) => void;
}) {
  const { t } = useTranslation();
  const projectId = useAppStore((s) => s.activeProjectId);
  const { colors, current, entities, found, labels, newName, pending, query, selected } = marks;
  // Marks store label names, so names are the ids here.
  const { ordered, pins, togglePin } = useLabelOrder(projectId, labels.map((l) => ({ id: l.name, name: l.name, color: l.color })));
  const search = useRef<HTMLInputElement>(null);
  const counts = new Map<string, number>();
  for (const e of entities) counts.set(e.label, (counts.get(e.label) ?? 0) + 1);

  // With text or a mark picked, a label applies to it. Otherwise it is kept ready for the next marks.
  const pick = (label: string) => {
    if (pending || current) marks.pickLabel(label);
    else onArm(armed === label ? null : label);
    marks.setQuery("");
  };

  const onKey = (e: KeyboardEvent) => {
    if (document.querySelector("dialog[open]") || isTyping(e.target)) return;
    if (e.ctrlKey || e.metaKey) {
      const key = e.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      e.preventDefault();
      marks.close();
      if (key === "y" || e.shiftKey) history.redo();
      else history.undo();
      return;
    }
    if (e.altKey) return;
    const act = (run: () => void) => {
      e.preventDefault();
      run();
    };
    const label = /^[1-9]$/.test(e.key) ? ordered[Number(e.key) - 1] : undefined;
    if (label) return act(() => pick(label.name));
    if (e.key === "Escape") return act(() => (pending || current ? marks.close() : onArm(null)));
    if (e.key === "/") return act(() => search.current?.focus());
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      if (entities.length === 0) return;
      const by = e.key === "ArrowRight" ? 1 : -1;
      const from = selected ?? (by === 1 ? -1 : 0);
      return act(() => marks.openMark((from + by + entities.length) % entities.length));
    }
    const key = e.key.toLowerCase();
    if (!e.repeat && key === "b") return act(() => pick(BENIGN_LABEL));
    if (!e.repeat && (key === "j" || key === "k")) return act(() => onStep(key === "j" ? 1 : -1));
    if (!current) return;
    // The physical key, because Shift changes the character.
    if (e.code === "BracketLeft" || e.code === "BracketRight") {
      return act(() => marks.move(e.shiftKey ? "start" : "end", e.code === "BracketRight" ? 1 : -1));
    }
    if (key === "m" && current.label !== BENIGN_LABEL) return act(() => marks.setAction(current.action === "mask" ? "retain" : "mask"));
    if (e.key === "Delete" || e.key === "Backspace") return act(marks.removeMark);
  };
  const latest = useRef(onKey);
  latest.current = onKey;
  useEffect(() => {
    const listen = (e: KeyboardEvent) => latest.current(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, []);

  const shown = query.trim() ? ordered.filter((l) => found.some((f) => f.name === l.name)) : ordered;
  const active = pending ? null : (current?.label ?? armed);
  return (
    <>
      <div className="sorot-pane-block">
        <h2>{t("verify:labels")}</h2>
        <input
          ref={search}
          className="sorot-input"
          placeholder={t("verify:findLabel")}
          aria-label={t("verify:findLabel")}
          value={query}
          onChange={(e) => marks.setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              marks.setQuery("");
              e.currentTarget.blur();
            }
            if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && query.trim() && shown[0]) {
              e.preventDefault();
              pick(shown[0].name);
              e.currentTarget.blur();
            }
          }}
        />
        <LabelPalette ordered={ordered} shown={shown} pins={pins} active={active} counts={counts} onPick={pick} onPin={togglePin} />
        {shown.length === 0 && <p className="sorot-muted">{t("verify:noLabel")}</p>}
        <Button aria-pressed={active === BENIGN_LABEL} title={t("verify:benignHint")} onClick={() => pick(BENIGN_LABEL)}>{t("verify:benign")}</Button>
        {(pending || current) && newName && newName !== BENIGN_LABEL && !labels.some((l) => l.name === newName) && (
          <Button onClick={() => void marks.addLabel()}>{t("verify:addLabel", { name: newName })}</Button>
        )}
        {marks.labelError && <p role="alert" style={{ fontWeight: 600 }}>{marks.labelError}</p>}
      </div>

      {(pending || current) && (
        <div className="sorot-pane-block" data-testid="picked-mark">
          <h2 style={{ overflowWrap: "anywhere" }}>
            {pending ? t("verify:newMark", { text: marks.chars.slice(pending.start, pending.end).join("") }) : t("verify:editMark", { text: current!.text })}
          </h2>
          {current && !pending && (
            <div className="sorot-row-nav">
              {current.label !== BENIGN_LABEL &&
                (["mask", "retain"] as const).map((action) => (
                  <Button key={action} variant={current.action === action ? "primary" : "default"} aria-pressed={current.action === action} onClick={() => marks.setAction(action)}>
                    {t(`verify:${action}`)}
                  </Button>
                ))}
              {(["start", "end"] as const).map((edge) => (
                <span key={edge} style={{ display: "inline-flex", gap: "4px", alignItems: "center", fontSize: "13px" }}>
                  {t(`verify:${edge}`)}
                  <Button aria-label={t(`verify:${edge}Back`)} onClick={() => marks.move(edge, -1)}>←</Button>
                  <Button aria-label={t(`verify:${edge}Forward`)} onClick={() => marks.move(edge, 1)}>→</Button>
                </span>
              ))}
              <Button onClick={marks.removeMark}>{t("verify:remove")}</Button>
            </div>
          )}
          <div className="sorot-row-nav">
            <Button
              onClick={() => {
                const { start, end } = (pending ?? current)!;
                marks.close();
                onComment({ start, end });
              }}
            >
              {t("discuss:commentPart")}
            </Button>
            <Button onClick={marks.close}>{t("verify:close")}</Button>
          </div>
        </div>
      )}

      <div className="sorot-pane-block">
        <h2>{t("work:adv.marks", { count: entities.length })}</h2>
        <ul className="sorot-mark-list" aria-label={t("verify:marks")}>
          {entities.map((e, i) => (
            <li key={e.start}>
              <button type="button" aria-pressed={selected === i} onClick={() => marks.openMark(i)}>
                <span className="sorot-swatch" style={{ background: colors.get(e.label) ?? "var(--sorot-active)" }} />
                <span className="sorot-palette-name">{e.text}</span>
                <span className="sorot-muted">{`${e.label} · ${t(`verify:${e.action}`)}`}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
