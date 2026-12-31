import { Fragment, useLayoutEffect } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../ui/primitives";
import type { TextRange } from "./spans";
import type { PiiMarks } from "./usePiiMarks";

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

/** The sentence with its marks. Text is selected here; the parent element is where a drag may start. */
export function PiiSentence({ marks, notes }: { marks: PiiMarks; notes: ReadonlyArray<TextRange & { n: number }> }) {
  const { t } = useTranslation();
  const { applyRange, box, chars, colors, entities, openMark, pending, selected, setTouched, touched } = marks;

  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    const watcher = new ResizeObserver(() => fitTags(root));
    watcher.observe(root);
    fitTags(root);
    return () => watcher.disconnect();
  }, [box, entities]);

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

  return (
    <>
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
    </>
  );
}
