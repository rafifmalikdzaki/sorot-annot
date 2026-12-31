import { useDeferredValue, useEffect, useMemo, useState } from "react";
import type { AnnotationRevision, Decision } from "@sorot/core";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@sorot/i18n";
import { isEmptyTag, type Item, type TagValue } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { useLabels, useRows, useTags } from "../overview/hooks";
import { TagInput } from "../tags/Tags";
import { openReviewAt } from "../overview/reviewStart";
import { MarkedText, RowPanel, STATE_COLOR } from "../overview/RowPanel";
import { ROW_STATES, buildRows, countLabels, type RowState } from "../overview/rows";
import { filterItemsFuzzy } from "./fuzzy";

const PAGE = 50;
const NO_FILTER = { split: "", state: "" as RowState | "", label: "", tag: "" };

/** First, last and the pages around the current one; null marks a gap. */
function pageList(page: number, pages: number): Array<number | null> {
  const near = [1, page - 1, page, page + 1, pages].filter((n) => n >= 1 && n <= pages);
  const list = [...new Set(near)].sort((a, b) => a - b);
  return list.flatMap((n, i) => (i > 0 && n - list[i - 1]! > 1 ? [null, n] : [n]));
}

function TagRows({ count, onTag }: { count: number; onTag: (fieldId: string, value: TagValue) => Promise<void> }) {
  const { t } = useTranslation();
  const labelSets = useAppStore((s) => s.labelSets);
  const fields = (labelSets[labelSets.length - 1]?.sampleFields ?? []).filter((f) => !f.archived && f.filledBy !== "annotator");
  const [picked, setPicked] = useState("");
  const [value, setValue] = useState<TagValue>(null);
  const [busy, setBusy] = useState(false);
  const field = fields.find((f) => f.id === picked) ?? fields[0];
  if (!field) return null;
  const apply = async () => {
    setBusy(true);
    await onTag(field.id, value);
    setValue(null);
    setBusy(false);
  };
  return (
    <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
      <select className="sorot-input" style={{ width: "auto" }} aria-label={t("data:tagsBulkTitle")} value={field.id} onChange={(e) => { setPicked(e.target.value); setValue(null); }}>
        {fields.map((f) => (
          <option key={f.id} value={f.id}>
            {f.name}
          </option>
        ))}
      </select>
      <TagInput field={field} value={value} onChange={setValue} />
      <Button disabled={busy || isEmptyTag(value) || count === 0} onClick={() => void apply()}>
        {t("overview:tagRows", { count })}
      </Button>
    </div>
  );
}

function AssignRows({ items }: { items: Item[] }) {
  const { t } = useTranslation();
  const { apiBaseUrl, activeProjectId, members, role } = useAppStore();
  const [userId, setUserId] = useState("");
  if (role !== "admin" && role !== "organizer") return null;
  const people = members.filter((m) => m.role === "annotator" && m.userId);
  return (
    <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
      <select className="sorot-input" style={{ width: "auto" }} value={userId} onChange={(e) => setUserId(e.target.value)} aria-label={t("data:assignTo")}>
        <option value="">{t("data:assignTo")}</option>
        {people.map((m) => (
          <option key={m.userId} value={m.userId}>{m.displayName}</option>
        ))}
      </select>
      <Button
        disabled={!userId || items.length === 0}
        onClick={() => {
          if (!activeProjectId) return;
          void fetch(`${apiBaseUrl}/api/projects/${activeProjectId}/assign`, {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ userId, itemIds: items.map((item) => item.id) })
          });
        }}
      >
        {t("data:assignRows")}
      </Button>
      <Button
        disabled={items.length === 0}
        onClick={() => {
          if (!activeProjectId) return;
          void fetch(`${apiBaseUrl}/api/projects/${activeProjectId}/jobs`, {
            method: "POST",
            credentials: "include",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ kind: "export", format: "jsonl", scope: "annotations", anonymize: true, itemIds: items.map((item) => item.id) })
          }).then(async (started) => {
            if (!started.ok) return;
            const job = (await started.json()) as { id: string };
            for (let i = 0; i < 50; i += 1) {
              await fetch(`${apiBaseUrl}/api/jobs/${job.id}/step`, { method: "POST", credentials: "include" });
              const status = await fetch(`${apiBaseUrl}/api/jobs/${job.id}`, { credentials: "include" });
              const body = (await status.json()) as { status: string; download?: string };
              if (body.status === "done" && body.download) {
                window.location.href = body.download;
                return;
              }
            }
          });
        }}
      >
        {t("data:exportFiltered")}
      </Button>
    </div>
  );
}

export function RowsBrowser({ onTag }: { onTag: (items: Item[], fieldId: string, value: TagValue) => Promise<void> }) {
  const { t } = useTranslation();
  const { locale, setRoute, store, apiBaseUrl, activeProjectId, projects } = useAppStore();
  const localRows = useRows();
  const [remoteRows, setRemoteRows] = useState<typeof localRows | null>(null);
  const [remoteTotal, setRemoteTotal] = useState<number | null>(null);
  const rows = remoteRows ?? localRows;
  const labels = useLabels();
  const [typed, setTyped] = useState("");
  const query = useDeferredValue(typed);
  const [filter, setFilter] = useState(NO_FILTER);
  const [wanted, setPage] = useState(1);
  const [picked, setPicked] = useState<string | null>(null);
  const [searchNote, setSearchNote] = useState(false);
  const num = (n: number) => formatNumber(n, locale);
  const online = store.capabilities.auth;
  const perItem = projects.find((p) => p.id === activeProjectId)?.annotatorsPerItem ?? 2;

  useEffect(() => {
    if (!online || !activeProjectId) {
      setRemoteRows(null);
      setRemoteTotal(null);
      return;
    }
    let live = true;
    const load = async () => {
      const items: Item[] = [];
      const revisions: AnnotationRevision[] = [];
      const decisions: Decision[] = [];
      const after = Math.max(0, wanted - 1) * 50;
      const q = new URLSearchParams({ limit: "50", after: String(after) });
      if (query.trim()) q.set("q", query.trim());
      if (filter.state) q.set("state", filter.state);
      if (filter.label) q.set("label", filter.label);
      if (filter.tag) q.set("tag", filter.tag);
      if (filter.split) q.set("split", filter.split);
      const res = await fetch(`${apiBaseUrl}/api/store/projects/${activeProjectId}/item-page?${q}`, { credentials: "include" });
      if (!res.ok) return;
      const page = (await res.json()) as { items: Item[]; positions?: number[]; revisions: AnnotationRevision[]; decisions: Decision[]; next: number | null; total: number; searchReady?: boolean };
      if (query.trim() && page.searchReady === false) setSearchNote(true);
      else setSearchNote(false);
      items.push(...page.items);
      revisions.push(...page.revisions);
      decisions.push(...page.decisions);
      if (!live) return;
      const built = buildRows(items, revisions, decisions, perItem).map((row, i) => ({
        ...row,
        number: (page.positions?.[i] ?? after + i) + 1
      }));
      setRemoteRows(built);
      setRemoteTotal(page.total);
    };
    void load();
    return () => {
      live = false;
    };
  }, [online, activeProjectId, apiBaseUrl, query, filter.state, filter.label, filter.tag, filter.split, perItem, wanted]);

  const splits = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of rows) counts.set(r.split, (counts.get(r.split) ?? 0) + 1);
    return [...counts];
  }, [rows]);
  const counts = useMemo(() => countLabels(rows), [rows]);
  const tagsOf = useTags();
  /** Every tag value in use, as `name|value`. Tags that differ on nearly every row are no help for finding rows. */
  const tagChoices = useMemo(() => {
    const names = new Map<string, Set<string>>();
    for (const r of rows) for (const [name, v] of Object.entries(tagsOf(r))) names.set(name, (names.get(name) ?? new Set()).add(String(v)));
    return [...names].filter(([, values]) => values.size <= 50).map(([name, values]) => [name, [...values].sort()] as const);
  }, [rows, tagsOf]);
  const matching = useMemo(
    () =>
      filterItemsFuzzy(
        rows.filter(
          (r) =>
            (!filter.split || r.split === filter.split) &&
            (!filter.state || r.state === filter.state) &&
            (!filter.label || r.labels.includes(filter.label)) &&
            (!filter.tag || Object.entries(tagsOf(r)).some(([name, v]) => `${name}|${String(v)}` === filter.tag))
        ),
        query,
        (r) => `${r.text} ${r.item.externalId ?? ""}`
      ),
    [rows, filter, query, tagsOf]
  );
  const pages = Math.max(1, Math.ceil((remoteTotal ?? matching.length) / PAGE));
  const page = Math.min(wanted, pages);
  const shown = remoteRows && remoteTotal != null ? remoteRows : matching.slice((page - 1) * PAGE, page * PAGE);
  const open = rows.find((r) => r.item.id === picked);
  const most = counts[0]?.n ?? 1;
  const review = (itemId: string) => {
    openReviewAt("queue", itemId);
    setRoute("review");
  };
  const change = (next: Partial<typeof NO_FILTER>) => {
    setFilter({ ...filter, ...next });
    setPage(1);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      {splits.length > 1 && (
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          {[["", rows.length] as const, ...splits].map(([name, n]) => (
            <button key={name} type="button" className="sorot-pill" aria-pressed={filter.split === name} onClick={() => change({ split: name })}>
              {name || t("overview:allParts")} · {num(n)}
            </button>
          ))}
        </div>
      )}
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        <input
          className="sorot-input"
          style={{ flex: "1 1 260px", width: "auto" }}
          placeholder={t("data:searchPlaceholder")}
          aria-label={t("common:search")}
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setPage(1);
          }}
        />
        {searchNote && <p style={{ fontSize: "13px" }}>{t("data:searchWaiting")}</p>}
        <select
          className="sorot-input"
          style={{ width: "auto" }}
          aria-label={t("data:tableStatus")}
          value={filter.state}
          onChange={(e) => change({ state: e.target.value as RowState | "" })}
        >
          <option value="">{t("overview:anyState")}</option>
          {ROW_STATES.map((s) => (
            <option key={s} value={s}>
              {t(`overview:state.${s}`)}
            </option>
          ))}
        </select>
        {counts.length > 0 && (
          <select
            className="sorot-input"
            style={{ width: "auto", maxWidth: "100%" }}
            aria-label={t("overview:labels")}
            value={filter.label}
            onChange={(e) => change({ label: e.target.value })}
          >
            <option value="">{t("overview:anyLabel")}</option>
            {counts.map((l) => (
              <option key={l.label} value={l.label}>
                {labels.name(l.label)} ({num(l.n)})
              </option>
            ))}
          </select>
        )}
        {tagChoices.length > 0 && (
          <select className="sorot-input" style={{ width: "auto", maxWidth: "100%" }} aria-label={t("tags:title")} value={filter.tag} onChange={(e) => change({ tag: e.target.value })}>
            <option value="">{t("tags:anyTag")}</option>
            {tagChoices.map(([name, values]) => (
              <optgroup key={name} label={name}>
                {values.map((v) => (
                  <option key={v} value={`${name}|${v}`}>
                    {`${name}: ${v}`}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        )}
        {(typed || filter.split || filter.state || filter.label || filter.tag) && (
          <Button
            onClick={() => {
              setTyped("");
              change(NO_FILTER);
            }}
          >
            {t("overview:clearFilters")}
          </Button>
        )}
      </div>
      <TagRows count={matching.length} onTag={(fieldId, value) => onTag(matching.map((r) => r.item), fieldId, value)} />
      <AssignRows items={shown.map((r) => r.item)} />

      <div className={open ? "sorot-split" : undefined}>
        <Card className="sorot-flush">
          <div style={{ overflowX: "auto" }}>
            <table className="sorot-table">
              <thead>
                <tr>
                  <th scope="col">#</th>
                  <th scope="col">
                    {t("data:tableText")}
                    <small>{t("overview:matching", { count: num(remoteRows && !filter.label && !filter.tag && !filter.split && !query.trim() && !filter.state ? (remoteTotal ?? matching.length) : matching.length) })}</small>
                  </th>
                  <th scope="col">
                    {t("overview:labels")}
                    <small>{t("overview:labelKinds", { count: counts.length })}</small>
                    <span className="sorot-histogram">
                      {counts.slice(0, 16).map((l) => (
                        <button
                          key={l.label}
                          type="button"
                          title={`${labels.name(l.label)}: ${num(l.n)}`}
                          aria-label={`${labels.name(l.label)}: ${num(l.n)}`}
                          aria-pressed={filter.label === l.label}
                          onClick={() => change({ label: filter.label === l.label ? "" : l.label })}
                        >
                          <span style={{ height: `${Math.max(8, (100 * l.n) / most)}%`, background: labels.color(l.label) }} />
                        </button>
                      ))}
                    </span>
                  </th>
                  <th scope="col">
                    {t("data:tableStatus")}
                    <small>{t("overview:doneOf", { done: num(rows.filter((r) => r.state === "done").length), total: num(rows.length) })}</small>
                    <span className="sorot-meter" aria-hidden="true">
                      {ROW_STATES.map((s) => {
                        const n = rows.filter((r) => r.state === s).length;
                        return <span key={s} style={{ flexGrow: n, minWidth: n && s !== "open" ? "3px" : 0, background: STATE_COLOR[s] }} />;
                      })}
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr
                    key={r.item.id}
                    aria-selected={picked === r.item.id}
                    tabIndex={0}
                    onClick={() => setPicked(r.item.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setPicked(r.item.id);
                      }
                    }}
                  >
                    <td>
                      <button type="button" className="sorot-link" aria-label={t("overview:openRow", { number: r.number })}>
                        {num(r.number)}
                      </button>
                    </td>
                    <td>
                      <span className="sorot-clamp">
                        <MarkedText text={r.text} answer={r.answer} limit={280} />
                      </span>
                    </td>
                    <td>
                      <span style={{ display: "flex", gap: "4px", flexWrap: "wrap" }}>
                        {r.labels.slice(0, 3).map((l) => (
                          <span key={l} className="sorot-chip" style={{ background: labels.color(l) }}>
                            {labels.name(l)}
                          </span>
                        ))}
                        {r.labels.length > 3 && <span className="sorot-chip">+{r.labels.length - 3}</span>}
                      </span>
                    </td>
                    <td>
                      <Badge bg={STATE_COLOR[r.state]}>{t(`overview:state.${r.state}`)}</Badge>
                      {r.submitted.length > 0 && <small>{t("overview:answersOnRow", { count: r.submitted.length })}</small>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {shown.length === 0 && <p style={{ padding: "16px" }}>{t(query.trim() ? "data:searchMiss" : "data:filterEmpty")}</p>}
          <nav aria-label={t("overview:pages")} className="sorot-pager">
            <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>
              {t("work:prev")}
            </Button>
            {pageList(page, pages).map((n, i) =>
              n === null ? (
                <span key={`gap-${i}`}>…</span>
              ) : (
                <Button key={n} variant={n === page ? "primary" : "default"} aria-current={n === page ? "page" : undefined} onClick={() => setPage(n)}>
                  {num(n)}
                </Button>
              )
            )}
            <Button disabled={page >= pages} onClick={() => setPage(page + 1)}>
              {t("work:next")}
            </Button>
          </nav>
        </Card>
        {open && <RowPanel key={open.item.id} row={open} onClose={() => setPicked(null)} onReview={review} />}
      </div>
    </div>
  );
}
