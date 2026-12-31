import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@sorot/i18n";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import type { TagValue } from "@sorot/core";
import { STATE_COLOR, errorKey, verifyCall, type LabelCounts, type RowPage, type RowState, type Summary } from "./api";
import { MarkedText, RowPanel, useLabelColors } from "./RowPanel";
import { TagInput, VerifyTags } from "./Tags";
import { Tabs } from "../../ui/Tabs";
import { useLoaded } from "./useLoaded";

const STATES = ["verified", "decision", "open"] as const;

/** Page numbers around the current one, with the first and last always there. */
function pageList(page: number, pages: number): Array<number | null> {
  const wanted = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  return wanted.flatMap((n, i) => (i > 0 && n - wanted[i - 1]! > 1 ? [null, n] : [n]));
}

export function VerifyData() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"rows" | "tags">("rows");
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <Tabs
        label={t("nav:data")}
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "rows" as const, name: t("tags:rowsTab") },
          { key: "tags" as const, name: t("tags:title") }
        ]}
      />
      {tab === "rows" ? <Rows /> : <VerifyTags />}
    </div>
  );
}

/** Gives every row on this page the same organizer tag. */
function TagPage({ itemIds, onDone }: { itemIds: string[]; onDone: () => void }) {
  const { t } = useTranslation();
  const fields = useSampleFields().filter((f) => f.filledBy === "organizer");
  const [fieldId, setFieldId] = useState("");
  const [value, setValue] = useState<TagValue>(null);
  const [note, setNote] = useState<string | null>(null);
  const field = fields.find((f) => f.id === fieldId);
  if (fields.length === 0) return null;
  const apply = async () => {
    try {
      await verifyCall("/tags", { itemIds, fieldId, value });
      setNote(t("tags:applied", { count: itemIds.length }));
      onDone();
    } catch (err) {
      setNote(t(errorKey(err)));
    }
  };
  return (
    <details>
      <summary style={{ cursor: "pointer", fontWeight: 600 }}>{t("tags:pageTitle")}</summary>
      <div style={{ display: "flex", gap: "10px", flexWrap: "wrap", alignItems: "end", marginTop: "8px" }}>
        <select
          className="sorot-input"
          style={{ width: "auto", maxWidth: "100%" }}
          aria-label={t("tags:pageTitle")}
          value={fieldId}
          onChange={(e) => {
            setFieldId(e.target.value);
            setValue(null);
            setNote(null);
          }}
        >
          <option value="">{t("tags:pickTag")}</option>
          {fields.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        {field && <TagInput field={field} value={value} onChange={setValue} />}
        <Button disabled={!field || value === null || itemIds.length === 0} onClick={() => void apply()}>
          {t("tags:apply", { count: itemIds.length })}
        </Button>
        {note && <span role="status">{note}</span>}
      </div>
    </details>
  );
}

function useSampleFields() {
  const labelSets = useAppStore((s) => s.labelSets);
  return (labelSets[labelSets.length - 1]?.sampleFields ?? []).filter((f) => !f.archived);
}

function Rows() {
  const { t } = useTranslation();
  const locale = useAppStore((s) => s.locale);
  const colors = useLabelColors();
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState({ q: "", split: "", state: "" as RowState | "", label: "", tag: "", page: 1 });
  const filterable = useSampleFields().filter((f) => f.options.length > 0);
  const [picked, setPicked] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const num = (n: number) => formatNumber(n, locale);

  const params = new URLSearchParams(
    Object.entries(query)
      .filter(([, v]) => v !== "")
      .map(([k, v]) => [k, String(v)])
  );
  const { data, previous, failed, reload } = useLoaded<RowPage>(`/items?${params}`);
  const { data: summary } = useLoaded<Summary>("/summary");
  const { data: counts } = useLoaded<LabelCounts>("/label-counts");

  const filter = (next: Partial<typeof query>) => setQuery((old) => ({ ...old, page: 1, ...next }));
  useEffect(() => {
    if (typed === query.q) return;
    const timer = setTimeout(() => filter({ q: typed }), 400);
    return () => clearTimeout(timer);
  }, [typed, query.q]);
  const goTo = (page: number) => {
    setQuery((old) => ({ ...old, page }));
    top.current?.scrollIntoView({ block: "start" });
  };

  const shown = previous;
  const total = summary?.total ?? 0;
  const labels = counts?.labels ?? [];
  const most = labels[0]?.n ?? 1;
  const active = query.q || query.split || query.state || query.label || query.tag;

  return (
    <div ref={top} style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h1 style={{ fontSize: "26px" }}>{t("nav:data")}</h1>

      <div role="group" aria-label={t("verify:split")} style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        {[{ name: "", count: (shown?.splits ?? []).reduce((sum, x) => sum + x.count, 0) }, ...(shown?.splits ?? [])].map((x) => (
          <button key={x.name} type="button" className="sorot-pill" aria-pressed={query.split === x.name} onClick={() => filter({ split: x.name })}>
            {x.name || t("verify:allSplits")} · {num(x.count)}
          </button>
        ))}
      </div>

      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        <input
          className="sorot-input"
          style={{ flex: "1 1 260px", width: "auto" }}
          placeholder={t("verify:search")}
          aria-label={t("verify:search")}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <select
          className="sorot-input"
          style={{ width: "auto" }}
          aria-label={t("verify:status")}
          value={query.state}
          onChange={(e) => filter({ state: e.target.value as RowState | "" })}
        >
          <option value="">{t("verify:allStates")}</option>
          {STATES.map((s) => (
            <option key={s} value={s}>
              {t(`verify:${s}`)}
            </option>
          ))}
        </select>
        <select
          className="sorot-input"
          style={{ width: "auto", maxWidth: "100%" }}
          aria-label={t("verify:label")}
          value={query.label}
          onChange={(e) => filter({ label: e.target.value })}
        >
          <option value="">{t("verify:allLabels")}</option>
          {labels.map((l) => (
            <option key={l.label} value={l.label}>
              {l.label} ({num(l.n)})
            </option>
          ))}
        </select>
        {filterable.length > 0 && (
          <select
            className="sorot-input"
            style={{ width: "auto", maxWidth: "100%" }}
            aria-label={t("tags:title")}
            value={query.tag}
            onChange={(e) => filter({ tag: e.target.value })}
          >
            <option value="">{t("tags:anyTag")}</option>
            {filterable.map((f) => (
              <optgroup key={f.id} label={f.name}>
                {f.options.map((o) => (
                  <option key={o.id} value={`${f.id}|${o.id}`}>
                    {o.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        )}
        {active && (
          <Button
            onClick={() => {
              setTyped("");
              setQuery({ q: "", split: "", state: "", label: "", tag: "", page: 1 });
            }}
          >
            {t("verify:clearFilters")}
          </Button>
        )}
      </div>

      <TagPage itemIds={data?.items.map((i) => i.id) ?? []} onDone={() => void reload()} />

      {!shown ? (
        <Card>
          <p>{t(failed ? "verify:loadFailed" : "verify:loading")}</p>
          {failed && <Button onClick={() => void reload()}>{t("verify:retry")}</Button>}
        </Card>
      ) : (
        <div className={picked ? "sorot-verify-grid" : undefined}>
          <Card className="sorot-flush">
            <div style={{ overflowX: "auto", opacity: data ? 1 : 0.55 }} aria-busy={!data}>
              <table className="sorot-table">
                <thead>
                  <tr>
                    <th scope="col">#</th>
                    <th scope="col">
                      {t("verify:sentence")}
                      <small>{t("verify:matching", { count: num(shown.total) })}</small>
                    </th>
                    <th scope="col">
                      {t("verify:labels")}
                      <small>{t("verify:labelKinds", { count: labels.length })}</small>
                      <span className="sorot-histogram">
                        {labels.slice(0, 16).map((l) => (
                          <button
                            key={l.label}
                            type="button"
                            title={`${l.label}: ${num(l.n)}`}
                            aria-label={`${l.label}: ${num(l.n)}`}
                            aria-pressed={query.label === l.label}
                            onClick={() => filter({ label: query.label === l.label ? "" : l.label })}
                          >
                            <span style={{ height: `${Math.max(8, (100 * l.n) / most)}%`, background: colors.get(l.label) ?? "var(--sorot-active)" }} />
                          </button>
                        ))}
                      </span>
                    </th>
                    <th scope="col">
                      {t("verify:status")}
                      {summary && (
                        <>
                          <small>{t("verify:doneOf", { done: num(summary.verified), total: num(total) })}</small>
                          <span className="sorot-meter" aria-hidden="true">
                            {STATES.map((s) => (
                              <span key={s} style={{ flexGrow: summary[s], minWidth: summary[s] && s !== "open" ? "3px" : 0, background: STATE_COLOR[s] }} />
                            ))}
                          </span>
                        </>
                      )}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.items.map((r) => (
                    <tr key={r.id} aria-selected={picked === r.id} onClick={() => setPicked(r.id)}>
                      <td>
                        <button type="button" className="sorot-link" aria-label={t("verify:openRow", { number: r.number })}>
                          {num(r.number)}
                        </button>
                      </td>
                      <td>
                        <span className="sorot-clamp">
                          <MarkedText text={r.text} entities={r.entities} colors={colors} cut={r.cut} />
                        </span>
                      </td>
                      <td>
                        <span style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                          {r.labels.slice(0, 3).map((l) => (
                            <span key={l} className="sorot-chip sorot-on-label" style={{ background: colors.get(l) ?? "var(--sorot-active)" }}>
                              {l}
                            </span>
                          ))}
                          {r.labels.length > 3 && <span className="sorot-chip">+{r.labels.length - 3}</span>}
                        </span>
                      </td>
                      <td>
                        <Badge bg={STATE_COLOR[r.state]}>{t(`verify:${r.state}`)}</Badge>
                        {r.checks > 0 && <small>{t("verify:checksOnRow", { count: r.checks })}</small>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {shown.items.length === 0 && <p style={{ padding: "16px" }}>{t("verify:noMatch")}</p>}
            <nav aria-label={t("verify:pages")} className="sorot-pager">
              <Button disabled={query.page <= 1} onClick={() => goTo(query.page - 1)}>
                {t("work:prev")}
              </Button>
              {pageList(query.page, shown.pages).map((n, i) =>
                n === null ? (
                  <span key={`gap-${i}`}>…</span>
                ) : (
                  <Button key={n} variant={n === query.page ? "primary" : "default"} aria-current={n === query.page ? "page" : undefined} onClick={() => goTo(n)}>
                    {num(n)}
                  </Button>
                )
              )}
              <Button disabled={query.page >= shown.pages} onClick={() => goTo(query.page + 1)}>
                {t("work:next")}
              </Button>
            </nav>
          </Card>
          {picked && <RowPanel key={picked} id={picked} onClose={() => setPicked(null)} />}
        </div>
      )}
    </div>
  );
}
