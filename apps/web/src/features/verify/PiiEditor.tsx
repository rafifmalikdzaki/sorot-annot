import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BENIGN_LABEL, buildMaskedText, codePointLength, entitiesKey, needsPiiComment, toCodePoints, type Item, type LabelSetVersion, type PiiAnswer, type PiiEntity } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { errorKey, itemEntities, itemText, verifyCall } from "./api";
import { nudge, placeMark, touchedMark, trimRange, type TextRange } from "./spans";

/** Keeps each floating label clear of the next mark on its line. The full name is in the list below. */
function fitTags(root: HTMLElement) {
  const right = root.getBoundingClientRect().right;
  const marks = [...root.querySelectorAll<HTMLElement>("mark")].map((el) => ({ el, box: el.getClientRects()[0] }));
  marks.forEach(({ el, box }, i) => {
    if (!box) return;
    const next = marks[i + 1]?.box;
    const limit = next && Math.abs(next.top - box.top) < 4 ? next.left - 4 : right;
    el.style.setProperty("--tag-max", `${Math.max(0, limit - box.left)}px`);
  });
}

/** The selected part of the sentence, in characters. A selection that runs past either end counts up to that end. */
function selectedRange(root: HTMLElement): TextRange | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!range.intersectsNode(root)) return null;
  const inside = document.createRange();
  inside.selectNodeContents(root);
  if (range.compareBoundaryPoints(Range.START_TO_START, inside) > 0) inside.setStart(range.startContainer, range.startOffset);
  if (range.compareBoundaryPoints(Range.END_TO_END, inside) < 0) inside.setEnd(range.endContainer, range.endOffset);
  const before = document.createRange();
  before.selectNodeContents(root);
  before.setEnd(inside.startContainer, inside.startOffset);
  const start = codePointLength(before.toString());
  return { start, end: start + codePointLength(inside.toString()) };
}

export function PiiEditor({
  item,
  value,
  onChange,
  notes = [],
  onComment
}: {
  item: Item;
  value: PiiAnswer;
  onChange: (next: PiiAnswer) => void;
  /** Commented parts of the sentence, with the number of their thread. */
  notes?: ReadonlyArray<TextRange & { n: number }>;
  onComment?: (range: TextRange) => void;
}) {
  const { t } = useTranslation();
  const labelSets = useAppStore((s) => s.labelSets);
  const text = itemText(item);
  const original = useMemo(() => itemEntities(item), [item]);
  const chars = useMemo(() => toCodePoints(text), [text]);
  const [selected, setSelected] = useState<number | null>(null);
  const [pending, setPending] = useState<TextRange | null>(null);
  const [query, setQuery] = useState("");
  const box = useRef<HTMLParagraphElement>(null);

  const [touched, setTouched] = useState<TextRange | null>(null);
  const [labelError, setLabelError] = useState<string | null>(null);

  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    const watcher = new ResizeObserver(() => fitTags(root));
    watcher.observe(root);
    fitTags(root);
    return () => watcher.disconnect();
  }, [value.entities]);

  const labels = (labelSets[labelSets.length - 1]?.labels ?? []).filter((l) => !l.archived && l.name !== BENIGN_LABEL);
  const colors = new Map([...labels.map((l) => [l.name, l.color] as const), [BENIGN_LABEL, "var(--sorot-border)"] as const]);
  const { entities } = value;
  const current = selected === null ? undefined : entities[selected];
  const changed = entitiesKey(original) !== entitiesKey(entities);

  const setEntities = (next: PiiEntity[]) => {
    const isChanged = entitiesKey(original) !== entitiesKey(next);
    onChange({ ...value, entities: next, maskOk: isChanged ? false : changed ? null : value.maskOk });
  };
  const close = () => {
    setSelected(null);
    setPending(null);
    setQuery("");
    setLabelError(null);
  };

  const openMark = (index: number) => {
    setPending(null);
    setQuery("");
    setSelected(index);
  };

  const readSelection = (): TextRange | null => {
    const range = box.current && selectedRange(box.current);
    return range ? trimRange(text, range) : null;
  };

  const applyRange = (range: TextRange) => {
    window.getSelection()?.removeAllRanges();
    setTouched(null);
    const hit = touchedMark(entities, range);
    if (hit !== null) {
      const mark = entities[hit]!;
      const next = placeMark(text, entities, range, mark.label, mark.action, hit);
      setEntities(next);
      setPending(null);
      setSelected(next.findIndex((e) => e.start === range.start));
    } else {
      setSelected(null);
      setPending(range);
    }
  };

  // People let go of the mouse anywhere: past the end, below the sentence, outside the card. So the whole page listens.
  // With a finger they adjust the selection handles first, so marking waits for a button.
  const latest = useRef({ readSelection, applyRange });
  latest.current = { readSelection, applyRange };
  useEffect(() => {
    let startedHere = false;
    let touch = window.matchMedia("(pointer: coarse)").matches;
    const onDown = (e: PointerEvent) => {
      startedHere = e.target instanceof Node && !!box.current?.parentElement?.contains(e.target);
      if (startedHere) touch = e.pointerType !== "mouse";
    };
    const onUp = () => {
      if (!startedHere || touch) return;
      startedHere = false;
      const range = latest.current.readSelection();
      if (range) latest.current.applyRange(range);
    };
    const onSelect = () => {
      const range = touch ? latest.current.readSelection() : null;
      if (range) setTouched(range);
    };
    document.addEventListener("pointerdown", onDown, true);
    document.addEventListener("mouseup", onUp);
    document.addEventListener("selectionchange", onSelect);
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("mouseup", onUp);
      document.removeEventListener("selectionchange", onSelect);
    };
  }, []);

  const pickLabel = (label: string) => {
    const range = pending ?? current;
    if (!range) return;
    const next = placeMark(
      text,
      entities,
      { start: range.start, end: range.end },
      label,
      label === BENIGN_LABEL ? "retain" : !current || current.label === BENIGN_LABEL ? "mask" : current.action,
      pending ? null : selected
    );
    setEntities(next);
    close();
  };

  const newName = query.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^[_0-9]+|_+$/g, "");
  const addLabel = async () => {
    setLabelError(null);
    try {
      const { labelSet, name } = await verifyCall<{ labelSet: LabelSetVersion; name: string }>("/labels", { name: query });
      const { labelSets: known } = useAppStore.getState();
      useAppStore.setState({ labelSets: [...known.filter((l) => l.version !== labelSet.version), labelSet] });
      pickLabel(name);
    } catch (err) {
      setLabelError(t(errorKey(err)));
    }
  };

  const parts: Array<{ start: number; end: number; index: number | null; waiting?: boolean }> = [];
  // Plain text, with the part still waiting for a label kept visible.
  const plain = (start: number, end: number) => {
    const from = pending ? Math.min(Math.max(pending.start, start), end) : end;
    const to = pending ? Math.max(Math.min(pending.end, end), from) : end;
    if (from > start) parts.push({ start, end: from, index: null });
    if (to > from) parts.push({ start: from, end: to, index: null, waiting: true });
    if (end > to) parts.push({ start: to, end, index: null });
  };
  let cursor = 0;
  entities.forEach((e, index) => {
    plain(cursor, e.start);
    parts.push({ start: e.start, end: e.end, index });
    cursor = e.end;
  });
  plain(cursor, chars.length);

  // Comment numbers are drawn by CSS on empty elements: any text here would shift every selected position.
  const withNotes = (start: number, end: number): React.ReactNode => {
    const inside = notes.filter((n) => n.start < end && n.end > start);
    if (inside.length === 0) return chars.slice(start, end).join("");
    const edges = [...new Set([start, end, ...inside.flatMap((n) => [n.start, n.end])])].filter((x) => x >= start && x <= end).sort((a, b) => a - b);
    return edges.slice(0, -1).map((from, i) => {
      const to = edges[i + 1]!;
      return (
        <Fragment key={from}>
          <span className={inside.some((n) => n.start <= from && n.end >= to) ? "sorot-noted" : undefined}>{chars.slice(from, to).join("")}</span>
          {inside.filter((n) => n.end === to).map((n) => (
            <span key={n.n} className="sorot-note" data-n={n.n} aria-hidden="true" />
          ))}
        </Fragment>
      );
    });
  };

  const hints = (item.content.hard_negatives as Array<{ value: string; kind: string }> | undefined) ?? [];
  const found = labels.filter((l) => l.name.toLowerCase().replaceAll("_", " ").includes(query.trim().toLowerCase().replaceAll("_", " ")));
  const move = (edge: "start" | "end", by: 1 | -1) => {
    if (selected === null) return;
    const next = nudge(text, entities, selected, edge, by);
    if (next) setEntities(next);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <Card>
        <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", flexWrap: "wrap", marginBottom: "8px" }}>
          <p style={{ fontSize: "14px" }}>{t("verify:selectHint")}</p>
          {changed && (
            <Button
              onClick={() => {
                setEntities(original);
                close();
              }}
            >
              {t("verify:reset")}
            </Button>
          )}
        </div>
        <p
          ref={box}
          aria-label={t("verify:sentence")}
          data-testid="pii-sentence"
          style={{ fontSize: "20px", lineHeight: 2.5, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        >
          {parts.map((p) => {
            const content = withNotes(p.start, p.end);
            if (p.index === null) {
              return (
                <span key={p.start} className={p.waiting ? "sorot-pii-waiting" : undefined}>
                  {content}
                </span>
              );
            }
            const e = entities[p.index]!;
            const index = p.index;
            // Not focusable: browsers cannot drag a selection out of a focusable element.
            // The buttons below give keyboard access.
            return (
              <mark
                key={p.start}
                data-label={e.label}
                title={e.label}
                data-selected={selected === index}
                className={`sorot-pii-mark${e.action === "retain" ? " sorot-pii-keep" : ""}`}
                style={{ "--mark": colors.get(e.label) ?? "var(--sorot-active)" } as React.CSSProperties}
                onClick={() => {
                  if (window.getSelection()?.isCollapsed !== false) openMark(index);
                }}
              >
                {content}
              </mark>
            );
          })}
        </p>
        {touched && (
          <div className="sorot-pii-touchbar">
            <Button variant="primary" onClick={() => applyRange(touched)}>
              {t("verify:markSelection", { text: chars.slice(touched.start, touched.end).join("") })}
            </Button>
            <Button onClick={() => setTouched(null)}>{t("common:cancel")}</Button>
          </div>
        )}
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
                  onClick={() => setEntities(entities.map((e, i) => (i === selected ? { ...e, action } : e)))}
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
              <Button
                onClick={() => {
                  setEntities(entities.filter((_, i) => i !== selected));
                  close();
                }}
              >
                {t("verify:remove")}
              </Button>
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
