import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDate, formatNumber } from "@sorot/i18n";
import type { Project } from "@sorot/core";
import { krippendorffAlpha } from "@sorot/metrics";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";
import { formatTime } from "../auth/LoginAndActivity";
import { verifyCall, verifyUrl, type Agreement, type Feed, type LabelCounts, type Summary, type Votes } from "./api";
import { useLabelColors } from "./RowPanel";
import { openReviewAt, type ReviewTab } from "./VerifyDecisions";
import { FeedList } from "./VerifyFeed";
import { useLoaded } from "./useLoaded";

function Waiting({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const { t } = useTranslation();
  if (!failed) return <Card>{t("verify:loading")}</Card>;
  return (
    <Card role="alert">
      <p style={{ marginBottom: "8px" }}>{t("verify:loadFailed")}</p>
      <Button onClick={onRetry}>{t("verify:retry")}</Button>
    </Card>
  );
}

function Bar({ name, value, total, color }: { name: string; value: number; total: number; color: string }) {
  const locale = useAppStore((s) => s.locale);
  const share = total > 0 ? value / total : 0;
  const percent = formatNumber(share, locale, { style: "percent", maximumFractionDigits: share < 0.1 ? 1 : 0 });
  return (
    <div className="sorot-bar-row">
      <span>{name}</span>
      <span className="sorot-track" aria-hidden="true">
        <span style={{ width: `${value > 0 ? Math.max(1, share * 100) : 0}%`, background: color }} />
      </span>
      <strong title={formatNumber(value, locale)}>{percent}</strong>
    </div>
  );
}

const DAY_MS = 86_400_000;
const CHART_DAYS = 14;

/** Rows checked per day, in the viewer's own time zone. */
function DailyChecks({ hours, open }: { hours: Array<{ hour: string; n: number }>; open: number }) {
  const { t } = useTranslation();
  const locale = useAppStore((s) => s.locale);
  const dayOf = (at: Date) => at.toDateString();
  const perDay = new Map<string, number>();
  for (const h of hours) perDay.set(dayOf(new Date(h.hour)), (perDay.get(dayOf(new Date(h.hour))) ?? 0) + h.n);
  const noon = new Date();
  noon.setHours(12, 0, 0, 0);
  const days = Array.from({ length: CHART_DAYS }, (_, i) => {
    const at = new Date(noon.getTime() - (CHART_DAYS - 1 - i) * DAY_MS);
    return { at, n: perDay.get(dayOf(at)) ?? 0 };
  });
  const most = Math.max(1, ...days.map((d) => d.n));
  const week = days.slice(-7);
  const first = week.findIndex((d) => d.n > 0);
  const sum = week.reduce((total, d) => total + d.n, 0);
  const pace = first < 0 ? 0 : sum / (week.length - first);
  return (
    <Card>
      <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("verify:dailyTitle")}</h2>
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
        {open === 0
          ? t("verify:paceDone")
          : sum < 20
          ? t("verify:paceEarly")
          : t("verify:pace", { count: formatNumber(Math.round(pace), locale), days: formatNumber(Math.ceil(open / pace), locale) })}
      </p>
    </Card>
  );
}

function ProjectTitle() {
  const { t } = useTranslation();
  const { projects, activeProjectId, selectProject } = useAppStore();
  return (
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
      <h1 style={{ fontSize: "28px" }}>{projects.find((p) => p.id === activeProjectId)?.name}</h1>
      {projects.length > 1 && (
        <select
          className="sorot-input"
          style={{ width: "auto" }}
          aria-label={t("home:title")}
          value={activeProjectId ?? ""}
          onChange={(e) => void selectProject(e.target.value)}
        >
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

export function VerifyHome() {
  const { t } = useTranslation();
  const { setRoute, locale } = useAppStore();
  const { data, failed, reload } = useLoaded<Summary>("/summary", 20_000);
  const num = (n: number) => formatNumber(n, locale);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <ProjectTitle />
      {!data ? (
        <Waiting failed={failed} onRetry={() => void reload()} />
      ) : data.team ? (
        <Dashboard data={data} team={data.team} onReload={reload} />
      ) : (
        <>
          <Card style={{ background: "var(--sorot-active)" }}>
            <h2 style={{ fontSize: "28px" }}>{t("verify:left", { count: num(data.open) })}</h2>
            <p style={{ margin: "4px 0 14px" }}>{t("verify:mine", { count: num(data.mine) })}</p>
            <Button variant="ink" onClick={() => setRoute("work")}>
              {t("verify:startWork")}
            </Button>
          </Card>
          <Pipeline data={data} />
        </>
      )}
    </div>
  );
}

function Pipeline({ data }: { data: Summary }) {
  const { t } = useTranslation();
  return (
    <Card>
      <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("verify:progressTitle")}</h2>
      <Bar name={t("verify:checkedRows")} value={data.total - data.open} total={data.total} color="var(--sorot-active)" />
      <Bar name={t("verify:verified")} value={data.verified} total={data.total} color="var(--sorot-label-1)" />
      {data.test.total > 0 && <Bar name={t("verify:testDone")} value={data.test.verified} total={data.test.total} color="var(--sorot-label-3)" />}
      <p className="sorot-muted" style={{ marginTop: "8px" }}>{t("verify:signOffNow", { count: data.minReviewers })}</p>
    </Card>
  );
}

function Dashboard({ data, team, onReload }: { data: Summary; team: NonNullable<Summary["team"]>; onReload: () => Promise<void> }) {
  const { t } = useTranslation();
  const { setRoute, locale, people } = useAppStore();
  const { data: counts } = useLoaded<LabelCounts>("/label-counts");
  const { data: feed } = useLoaded<Feed>("/feed", 20_000);
  const colors = useLabelColors();
  const [notice, setNotice] = useState<string | null>(null);
  const num = (n: number) => formatNumber(n, locale);
  const review = (tab: ReviewTab) => {
    openReviewAt(tab);
    setRoute("review");
  };

  const release = async (userId: string) => {
    try {
      const res = await verifyCall<{ released: number }>("/release", { userId });
      setNotice(t("verify:released", { count: res.released }));
      await onReload();
    } catch {
      setNotice(t("verify:errors.unknown"));
    }
  };

  const idle = people.filter((p) => !team.people.some((x) => x.id === p.id && x.done > 0)).length;
  const resets = people.filter((p) => p.resetRequest).length;
  const labels = counts?.labels ?? [];
  const marked = labels.reduce((sum, l) => sum + l.n, 0);
  const rows = [...team.people, ...people.filter((p) => !team.people.some((x) => x.id === p.id)).map((p) => ({ id: p.id, name: p.name, done: 0, clean: 0, waiting: 0, last: null }))];

  return (
    <>
      <div className="sorot-tiles">
        {(
          [
            [data.total, "verify:totalRows", "data"],
            [data.total - data.open, "verify:checkedRows", "feed"],
            [data.verified, "verify:verified", "feed"],
            [data.decision, "verify:decision", "queue"]
          ] as const
        ).map(([n, key, to]) => (
          <button key={key} type="button" className="sorot-tile" onClick={() => (to === "data" ? setRoute("data") : review(to))}>
            <strong>{num(n)}</strong>
            <span>{t(key)}</span>
          </button>
        ))}
      </div>

      <div className="sorot-two">
        <Pipeline data={data} />
        <Card>
          <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("verify:labelShare")}</h2>
          {labels.slice(0, 6).map((l) => (
            <Bar key={l.label} name={l.label} value={l.n} total={marked} color={colors.get(l.label) ?? "var(--sorot-active)"} />
          ))}
          {!counts && <p>{t("verify:loading")}</p>}
        </Card>
      </div>

      <div className="sorot-two">
        <DailyChecks hours={team.hours} open={data.open} />
        <Card>
          <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("verify:attention")}</h2>
          <ul className="sorot-attention">
            {data.decision > 0 && (
              <li>
                <button type="button" className="sorot-link" onClick={() => review("queue")}>
                  {t("verify:attentionDecision", { count: num(data.decision) })}
                </button>
              </li>
            )}
            {resets > 0 && <li>{t("verify:attentionReset", { count: resets })}</li>}
            {idle > 0 && <li>{t("verify:attentionIdle", { count: idle })}</li>}
            {data.decision + resets + idle === 0 && <li>{t("verify:attentionNone")}</li>}
          </ul>
          <Button variant="ink" onClick={() => setRoute("work")}>
            {t("verify:startWork")}
          </Button>
        </Card>
      </div>

      <Card className="sorot-flush">
        <h2 style={{ fontSize: "18px", padding: "16px 16px 8px" }}>{t("verify:people")}</h2>
        <div style={{ overflowX: "auto" }}>
          <table className="sorot-table sorot-plain">
            <thead>
              <tr>
                <th scope="col">{t("verify:person")}</th>
                <th scope="col">{t("verify:checkedRows")}</th>
                <th scope="col">{t("verify:cleanShare")}</th>
                <th scope="col">{t("verify:waitingRows")}</th>
                <th scope="col">{t("verify:lastActive")}</th>
                <th scope="col">
                  <span className="sr-only">{t("verify:release")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td>
                    <strong>{p.name}</strong>
                  </td>
                  <td>{num(p.done)}</td>
                  <td>{p.done > 0 ? formatNumber(p.clean / p.done, locale, { style: "percent" }) : "—"}</td>
                  <td>{num(p.waiting)}</td>
                  <td>{p.last ? formatTime(p.last) : t("verify:notStarted")}</td>
                  <td>{p.waiting > 0 && <Button onClick={() => void release(p.id)}>{t("verify:release")}</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {notice && (
          <p role="status" style={{ padding: "10px 16px" }}>
            {notice}
          </p>
        )}
      </Card>

      <Card className="sorot-flush">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", padding: "16px 16px 8px" }}>
          <h2 style={{ fontSize: "18px" }}>{t("verify:feedTitle")}</h2>
          <button type="button" className="sorot-link" onClick={() => review("feed")}>
            {t("verify:seeAll")}
          </button>
        </div>
        {feed && feed.events.length > 0 ? (
          <FeedList events={feed.events.slice(0, 5)} onPick={() => review("feed")} />
        ) : (
          <p style={{ padding: "0 16px 16px" }}>{t(feed ? "verify:feedEmpty" : "verify:loading")}</p>
        )}
      </Card>
    </>
  );
}

/** Each split pair is one yes and one no; order does not matter to alpha. */
function alpha(votes: Votes) {
  const pair = (a: string, b: string, n: number) => Array.from({ length: n }, () => [a, b]);
  return krippendorffAlpha([...pair("yes", "yes", votes.yes), ...pair("no", "no", votes.no), ...pair("yes", "no", votes.split)]);
}

export function VerifyResults() {
  const { t } = useTranslation();
  const { role, locale } = useAppStore();
  const { data, failed, reload } = useLoaded<Agreement>("/agreement");
  const canExport = role === "admin" || role === "organizer";
  const score = (n: number | null) =>
    n === null ? "—" : formatNumber(n, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const alphaText = (votes: Votes) => {
    const a = alpha(votes);
    return a.defined ? score(a.value) : <span style={{ fontSize: "14px" }}>{t("verify:undefinedScore")}</span>;
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <h1 style={{ fontSize: "26px" }}>{t("results:title")}</h1>
      {!data ? (
        <Waiting failed={failed} onRetry={() => void reload()} />
      ) : (
        <Card>
          <h2 style={{ fontSize: "18px", marginBottom: "8px" }}>{t("verify:agreementTitle")}</h2>
          {!data.enough ? (
            <p>{t("verify:agreementFew", { count: data.pairs, min: data.minPairs })}</p>
          ) : (
            <>
              <p>{t("verify:agreementPairs", { count: data.pairs })}</p>
              <dl className="sorot-verify-stats">
                {(
                  [
                    ["exactSpans", score(data.exactSpans)],
                    ["spanF1", score(data.spanF1)],
                    ["maskAlpha", alphaText(data.mask)],
                    ["sentenceAlpha", alphaText(data.sentence)]
                  ] as const
                ).map(([key, value]) => (
                  <div key={key}>
                    <dt>{t(`verify:${key}`)}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </Card>
      )}
      {canExport && (
        <Card>
          <h2 style={{ fontSize: "18px", marginBottom: "8px" }}>{t("verify:exportTitle")}</h2>
          <p style={{ marginBottom: "12px" }}>{t("verify:exportBody")}</p>
          <a className="sorot-btn sorot-btn-ink" href={verifyUrl("/export")} download="pii-verified.jsonl">
            {t("verify:exportButton")}
          </a>
        </Card>
      )}
    </div>
  );
}

/** How many people must check a row before it counts as done. */
export function SignOffSettings() {
  const { t } = useTranslation();
  const { projects, activeProjectId } = useAppStore();
  const saved = projects.find((p) => p.id === activeProjectId)?.annotatorsPerItem ?? 1;
  const [value, setValue] = useState(saved);
  const [message, setMessage] = useState<string | null>(null);

  const save = async () => {
    try {
      const { project } = await verifyCall<{ project: Project }>("/settings", { minReviewers: value });
      const { projects: known } = useAppStore.getState();
      useAppStore.setState({ projects: known.map((p) => (p.id === project.id ? project : p)) });
      setMessage(t("verify:signOffSaved"));
    } catch {
      setMessage(t("verify:errors.unknown"));
    }
  };

  return (
    <Card>
      <h2 style={{ fontSize: "18px", marginBottom: "6px" }}>{t("verify:signOffTitle")}</h2>
      <p style={{ marginBottom: "12px", maxWidth: "65ch" }}>{t("verify:signOffBody")}</p>
      <div style={{ display: "flex", gap: "8px", alignItems: "end", flexWrap: "wrap" }}>
        <label style={{ fontSize: "13px", fontWeight: 600 }}>
          {t("verify:signOffLabel")}
          <select
            className="sorot-input"
            value={value}
            onChange={(e) => {
              setMessage(null);
              setValue(Number(e.target.value));
            }}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <Button variant="primary" disabled={value === saved} onClick={() => void save()}>
          {t("common:save")}
        </Button>
      </div>
      {value > saved && <p style={{ marginTop: "10px", fontWeight: 600 }}>{t("verify:signOffRaise")}</p>}
      {message && (
        <p role="status" style={{ marginTop: "10px", fontWeight: 600 }}>
          {message}
        </p>
      )}
    </Card>
  );
}
