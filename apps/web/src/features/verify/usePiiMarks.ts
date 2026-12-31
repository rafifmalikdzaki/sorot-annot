import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { BENIGN_LABEL, codePointLength, entitiesKey, toCodePoints, type Item, type LabelSetVersion, type PiiAnswer, type PiiEntity } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { errorKey, itemEntities, itemText, verifyCall } from "./api";
import { nudge, placeMark, touchedMark, trimRange, type TextRange } from "./spans";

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

export type PiiMarks = ReturnType<typeof usePiiMarks>;

/** Everything about marking one sentence, shared by the Simple and Advanced screens. */
export function usePiiMarks({
  item,
  value,
  onChange,
  armed = null
}: {
  item: Item;
  value: PiiAnswer;
  onChange: (next: PiiAnswer) => void;
  /** A label picked beforehand, given to every new mark straight away. */
  armed?: string | null;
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
    } else if (armed) {
      const next = placeMark(text, entities, range, armed, armed === BENIGN_LABEL ? "retain" : "mask");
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
  const found = labels.filter((l) => l.name.toLowerCase().replaceAll("_", " ").includes(query.trim().toLowerCase().replaceAll("_", " ")));
  const move = (edge: "start" | "end", by: 1 | -1) => {
    if (selected === null) return;
    const next = nudge(text, entities, selected, edge, by);
    if (next) setEntities(next);
  };
  const setAction = (action: PiiEntity["action"]) => setEntities(entities.map((e, i) => (i === selected ? { ...e, action } : e)));
  const removeMark = () => {
    setEntities(entities.filter((_, i) => i !== selected));
    close();
  };
  const reset = () => {
    setEntities(original);
    close();
  };

  return {
    addLabel, applyRange, box, changed, chars, close, colors, current, entities, found, item, labelError, labels, move, newName,
    openMark, pending, pickLabel, query, removeMark, reset, selected, setAction, setQuery, setTouched, text, touched
  };
}
