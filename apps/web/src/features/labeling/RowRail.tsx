import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export interface RailRow {
  id: string;
  done: boolean;
  text: string;
}

/** Must match the height of .sorot-rail-row. */
const ROW = 40;
const EXTRA = 8;

/** Every row at a glance. Only the visible ones are drawn, so thousands stay quick. */
export function RowRail({ rows, index, disabled = false, onGo }: { rows: readonly RailRow[]; index: number; disabled?: boolean; onGo: (index: number) => void }) {
  const { t } = useTranslation();
  const [show, setShow] = useState<"all" | "open" | "done">("all");
  const [query, setQuery] = useState("");
  const [view, setView] = useState({ top: 0, height: 600 });
  const list = useRef<HTMLDivElement>(null);
  const wanted = query.trim().toLowerCase();
  const shown = useMemo(
    () =>
      rows.flatMap((r, i) =>
        (show === "all" || (show === "done") === r.done) && (!wanted || `${i + 1} ${r.text.toLowerCase()}`.includes(wanted)) ? [{ ...r, at: i }] : []
      ),
    [rows, show, wanted]
  );
  const openAt = shown.findIndex((r) => r.at === index);

  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const watcher = new ResizeObserver(() => setView({ top: el.scrollTop, height: el.clientHeight }));
    watcher.observe(el);
    return () => watcher.disconnect();
  }, []);

  useEffect(() => {
    const el = list.current;
    if (!el || openAt < 0) return;
    const top = openAt * ROW;
    if (top < el.scrollTop || top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top - el.clientHeight / 3;
  }, [openAt]);

  const from = Math.max(0, Math.floor(view.top / ROW) - EXTRA);
  const to = Math.min(shown.length, Math.ceil((view.top + view.height) / ROW) + EXTRA);
  return (
    <nav className="sorot-rail" aria-label={t("work:adv.rows")}>
      <div className="sorot-rail-head">
        <input className="sorot-input" placeholder={t("work:adv.findRow")} aria-label={t("work:adv.findRow")} value={query} onChange={(e) => setQuery(e.target.value)} />
        <div role="group" aria-label={t("work:adv.filter")} className="sorot-segments">
          {(["all", "open", "done"] as const).map((key) => (
            <button key={key} type="button" aria-pressed={show === key} onClick={() => setShow(key)}>
              {t(`work:adv.${key}`)}
            </button>
          ))}
        </div>
      </div>
      <div ref={list} className="sorot-rail-list" onScroll={(e) => setView({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight })}>
        <div style={{ height: shown.length * ROW, position: "relative" }}>
          {shown.slice(from, to).map((r, i) => (
            <button
              key={r.id}
              type="button"
              className="sorot-rail-row"
              style={{ top: (from + i) * ROW }}
              aria-current={r.at === index ? "true" : undefined}
              disabled={disabled}
              title={r.text}
              onClick={() => onGo(r.at)}
            >
              <span className="sorot-rail-state" data-done={r.done} role="img" aria-label={t(r.done ? "work:adv.done" : "work:adv.open")} />
              <span className="sorot-rail-n">{r.at + 1}</span>
              <span className="sorot-rail-text">{r.text}</span>
            </button>
          ))}
        </div>
        {shown.length === 0 && <p className="sorot-muted" style={{ padding: "12px" }}>{t("work:adv.noRows")}</p>}
      </div>
    </nav>
  );
}
