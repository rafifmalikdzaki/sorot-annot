import { useTranslation } from "react-i18next";
import { formatDate, formatNumber } from "@sorot/i18n";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";
import { formatTime } from "../auth/LoginAndActivity";
import { ActivityList } from "./ActivityFeed";
import { useActivity, useLabels, useLiveRefresh, useNames, useRows } from "./hooks";
import { openReviewAt, type ReviewTab } from "./reviewStart";
import { countLabels, type Activity, type Row, type RowState } from "./rows";

const DAY_MS = 86_400_000;
const CHART_DAYS = 14;

function Bar({ name, value, total, color }: { name: string; value: number; total: number; color: string }) {
  const locale = useAppStore((s) => s.locale);
  const share = total > 0 ? value / total : 0;
  return (
    <div className="sorot-bar-row">
      <span>{name}</span>
      <span className="sorot-track" aria-hidden="true">
        <span style={{ width: `${value > 0 ? Math.max(1, share * 100) : 0}%`, background: color }} />
      </span>
      <strong title={formatNumber(value, locale)}>
        {formatNumber(share, locale, { style: "percent", maximumFractionDigits: share > 0 && share < 0.1 ? 1 : 0 })}
      </strong>
    </div>
  );
}

/** Answers per day, in the viewer's own time zone, and how long the rest would take. */
function DailyAnswers({ answers, left }: { answers: Activity[]; left: number }) {
  const { t } = useTranslation();
  const locale = useAppStore((s) => s.locale);
  const perDay = new Map<string, number>();
  for (const a of answers) {
    const day = new Date(a.at).toDateString();
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
  }
  const noon = new Date();
  noon.setHours(12, 0, 0, 0);
  const days = Array.from({ length: CHART_DAYS }, (_, i) => {
    const at = new Date(noon.getTime() - (CHART_DAYS - 1 - i) * DAY_MS);
    return { at, n: perDay.get(at.toDateString()) ?? 0 };
  });
  const most = Math.max(1, ...days.map((d) => d.n));
  const week = days.slice(-7);
  const first = week.findIndex((d) => d.n > 0);
  const sum = week.reduce((total, d) => total + d.n, 0);
  const pace = first < 0 ? 0 : sum / (week.length - first);
  return (
    <Card>
      <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("overview:daily")}</h2>
      <ol className="sorot-days">
        {days.map((d) => (
          <li key={d.at.toISOString()} title={`${formatDate(d.at, locale)}: ${formatNumber(d.n, locale)}`}>
            <span>{d.n > 0 ? formatNumber(d.n, locale) : ""}</span>
            <span aria-hidden="true" style={{ height: `${(70 * d.n) / most}px` }} />
            <small>{d.at.getDate()}</small>
          </li>
        ))}
      </ol>
      <p className="sorot-muted" style={{ marginTop: "8px" }}>
        {left === 0
          ? t("overview:paceDone")
          : sum < 20
            ? t("overview:paceEarly")
            : t("overview:pace", { count: formatNumber(Math.round(pace), locale), days: formatNumber(Math.ceil(left / pace), locale) })}
      </p>
    </Card>
  );
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function PeopleTable({ rows, activity }: { rows: Row[]; activity: Activity[] }) {
  const { t } = useTranslation();
  const { locale, people } = useAppStore();
  const nameOf = useNames();
  const stats = new Map<string, { done: number; flagged: number; seconds: number[]; decided: number; last: string | null }>();
  const of = (id: string) => {
    const known = stats.get(id) ?? { done: 0, flagged: 0, seconds: [], decided: 0, last: null };
    stats.set(id, known);
    return known;
  };
  for (const row of rows) {
    for (const r of row.submitted) {
      const person = of(r.actorId);
      person.done += 1;
      if (r.flags.length > 0) person.flagged += 1;
      if (r.seconds > 0) person.seconds.push(r.seconds);
    }
    for (const d of row.decisions) of(d.reviewerId).decided += 1;
  }
  // Newest first, so the first time a person appears is their last activity.
  for (const e of activity) {
    const person = of(e.actorId);
    person.last ??= e.at;
  }
  for (const p of people) if (p.role === "annotator") of(p.id);
  const num = (n: number) => formatNumber(n, locale);
  return (
    <Card className="sorot-flush">
      <h2 style={{ fontSize: "18px", padding: "16px 16px 8px" }}>{t("overview:people")}</h2>
      {stats.size === 0 ? (
        <p style={{ padding: "0 16px 16px" }}>{t("overview:feedEmpty")}</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table className="sorot-table sorot-plain">
            <thead>
              <tr>
                {(["person", "answered", "flaggedRows", "decided", "typicalTime", "lastActive"] as const).map((k) => (
                  <th key={k} scope="col">
                    {t(`overview:${k}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...stats].sort((a, b) => b[1].done - a[1].done).map(([id, p]) => (
                <tr key={id}>
                  <td>
                    <strong>{nameOf(id)}</strong>
                  </td>
                  <td>{num(p.done)}</td>
                  <td>{num(p.flagged)}</td>
                  <td>{num(p.decided)}</td>
                  <td>{p.seconds.length > 0 ? t("overview:seconds", { count: num(Math.round(median(p.seconds))) }) : "—"}</td>
                  <td>{p.last ? formatTime(p.last) : t("overview:notStarted")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** What an organizer needs at a glance: progress, pace, people, and what is waiting for them. */
export function Dashboard() {
  const { t } = useTranslation();
  const { setRoute, locale, people, projects, activeProjectId, overview } = useAppStore();
  useLiveRefresh();
  const rows = useRows();
  const activity = useActivity();
  const labels = useLabels();
  const perItem = projects.find((p) => p.id === activeProjectId)?.annotatorsPerItem ?? 2;
  const num = (n: number) => formatNumber(n, locale);
  const count = (state: RowState) => rows.filter((r) => r.state === state).length;
  const [done, decision, partial, open] = overview
    ? [overview.done, overview.decision, overview.partial, overview.open]
    : [count("done"), count("decision"), count("partial"), count("open")];
  const totalRows = overview?.total ?? rows.length;
  const answers = activity.filter((e) => e.kind === "submitted" || e.kind === "flagged" || e.kind === "changed");
  const firstAnswers = answers.filter((e) => e.kind !== "changed");
  const left = rows.reduce((sum, r) => sum + (r.state === "open" || r.state === "partial" ? Math.max(0, perItem - r.submitted.length) : 0), 0);
  const labelCounts = overview?.labels?.length ? overview.labels : countLabels(rows);
  const marked = labelCounts.reduce((sum, l) => sum + l.n, 0);
  const active = new Set((overview?.people ?? []).map((p) => p.actorId).concat(answers.map((e) => e.actorId)));
  const idle = people.filter((p) => p.role === "annotator" && !active.has(p.id)).length;
  const leftFromServer = overview ? Math.max(0, overview.open + overview.partial) : left;
  const review = (tab: ReviewTab, itemId: string | null = null) => {
    openReviewAt(tab, itemId);
    setRoute("review");
  };

  if (totalRows === 0) {
    return (
      <Card>
        <h2 style={{ fontSize: "20px", marginBottom: "6px" }}>{t("overview:noDataTitle")}</h2>
        <p style={{ marginBottom: "14px" }}>{t("overview:noDataBody")}</p>
        <Button variant="ink" onClick={() => setRoute("data")}>
          {t("overview:addData")}
        </Button>
      </Card>
    );
  }

  return (
    <>
      <div className="sorot-tiles">
        {(
          [
            [totalRows, "totalRows", () => setRoute("data")],
            [overview?.answered ?? rows.length - open, "answeredRows", () => review("feed")],
            [done, "doneRows", () => review("feed")],
            [decision, "decisionRows", () => review("queue")]
          ] as const
        ).map(([n, key, onClick]) => (
          <button key={key} type="button" className="sorot-tile" onClick={onClick}>
            <strong>{num(n)}</strong>
            <span>{t(`overview:${key}`)}</span>
          </button>
        ))}
      </div>

      <div className="sorot-two">
        <Card>
          <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("overview:progress")}</h2>
          <Bar name={t("overview:answeredRows")} value={overview?.answered ?? rows.length - open} total={totalRows} color="var(--sorot-active)" />
          <Bar name={t("overview:doneRows")} value={done} total={totalRows} color="var(--sorot-label-1)" />
          <p className="sorot-muted" style={{ marginTop: "8px" }}>{t("overview:perItem", { count: perItem })}</p>
        </Card>
        <Card>
          <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("overview:commonLabels")}</h2>
          {labelCounts.slice(0, 6).map((l) => (
            <Bar key={l.label} name={labels.name(l.label)} value={l.n} total={marked} color={labels.color(l.label)} />
          ))}
          {labelCounts.length === 0 && <p>{t("overview:noLabels")}</p>}
        </Card>
      </div>

      <div className="sorot-two">
        <DailyAnswers answers={firstAnswers} left={leftFromServer} />
        <Card>
          <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("overview:attention")}</h2>
          <ul className="sorot-attention">
            {decision > 0 && (
              <li>
                <button type="button" className="sorot-link" onClick={() => review("queue")}>
                  {t("overview:attentionDecision", { count: num(decision) })}
                </button>
              </li>
            )}
            {partial > 0 && <li>{t("overview:attentionPartial", { count: num(partial) })}</li>}
            {idle > 0 && <li>{t("overview:attentionIdle", { count: num(idle) })}</li>}
            {decision + partial + idle === 0 && <li>{t("overview:attentionNone")}</li>}
          </ul>
          <Button variant="ink" onClick={() => setRoute("work")}>
            {t("overview:startLabeling")}
          </Button>
        </Card>
      </div>

      <PeopleTable rows={rows} activity={activity} />

      <Card className="sorot-flush">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", padding: "16px 16px 8px" }}>
          <h2 style={{ fontSize: "18px" }}>{t("overview:latest")}</h2>
          <button type="button" className="sorot-link" onClick={() => review("feed")}>
            {t("overview:seeAll")}
          </button>
        </div>
        {activity.length > 0 ? (
          <ActivityList events={activity.slice(0, 5)} onPick={() => review("feed")} />
        ) : (
          <p style={{ padding: "0 16px 16px" }}>{t("overview:feedEmpty")}</p>
        )}
      </Card>
    </>
  );
}
