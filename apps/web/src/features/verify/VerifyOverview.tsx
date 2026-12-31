import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDate, formatNumber } from "@sorot/i18n";
import type { Project } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";
import { formatTime } from "../auth/LoginAndActivity";
import { verifyCall, type Feed, type LabelCounts, type MyWork, type Summary, type ThreadList } from "./api";
import { useLabelColors } from "./RowPanel";
import { openReviewAt, type ReviewTab } from "./reviewTab";
import { FeedList } from "./VerifyFeed";
import { useLoaded } from "./useLoaded";

function Waiting({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  const { t } = useTranslation();
  if (!failed) {
    return (
      <Card>
        <div className="sorot-wait" role="status">
          <p>{t("verify:loading")}</p>
        </div>
      </Card>
    );
  }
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
function DailyChecks({ hours, open }: { hours: Array<{ hour: string; n: number }>; open?: number }) {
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
  const empty = days.every((d) => d.n === 0);
  const week = days.slice(-7);
  const first = week.findIndex((d) => d.n > 0);
  const sum = week.reduce((total, d) => total + d.n, 0);
  const pace = first < 0 ? 0 : sum / (week.length - first);
  return (
    <Card>
      <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t(open === undefined ? "verify:myDaily" : "verify:dailyTitle")}</h2>
      {empty ? (
        <p className="sorot-muted">{t("verify:dailyEmpty")}</p>
      ) : (
        <ol className="sorot-days">
          {days.map((d) => (
            <li key={d.at.toISOString()} title={`${formatDate(d.at, locale)}: ${formatNumber(d.n, locale)}`}>
              <span>{d.n > 0 ? formatNumber(d.n, locale) : ""}</span>
              <span
                aria-hidden="true"
                data-empty={d.n === 0 ? "true" : undefined}
                style={{ height: d.n > 0 ? `${(70 * d.n) / most}px` : "10px" }}
              />
              <small>{d.at.getDate()}</small>
            </li>
          ))}
        </ol>
      )}
      {open !== undefined && <p className="sorot-muted" style={{ marginTop: "8px" }}>
        {open === 0
          ? t("verify:paceDone")
          : sum < 20
          ? t("verify:paceEarly")
          : t("verify:pace", { count: formatNumber(Math.round(pace), locale), days: formatNumber(Math.ceil(open / pace), locale) })}
      </p>}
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
  const { data, failed, reload } = useLoaded<Summary>("/summary", 20_000);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <ProjectTitle />
      {!data ? (
        <Waiting failed={failed} onRetry={() => void reload()} />
      ) : data.team ? (
        <Dashboard data={data} team={data.team} onReload={reload} />
      ) : (
        <MyHome data={data} />
      )}
    </div>
  );
}

const FINDS = ["missed", "label", "visible", "boundary", "sentence"] as const;

/** A reviewer's start page: their own work only, with no ranking and no speed, so nobody is pushed to rush. */
function MyHome({ data }: { data: Summary }) {
  const { t } = useTranslation();
  const { setRoute, locale } = useAppStore();
  const { data: my, failed, reload } = useLoaded<MyWork>("/me", 60_000);
  const { data: talk } = useLoaded<ThreadList>("/threads?show=open", 60_000);
  const num = (n: number) => formatNumber(n, locale);
  if (!my) return <Waiting failed={failed} onRetry={() => void reload()} />;
  const replies = (talk?.threads ?? []).filter((th) => th.comments.some((m) => m.mine) && !th.comments.at(-1)!.mine).length;
  const { clean = 0, changed = 0, flagged = 0 } = my.outcomes;
  const done = clean + changed + flagged;
  const found = FINDS.filter((k) => my.finds[k] > 0);
  const most = Math.max(...FINDS.map((k) => my.finds[k]));
  const { same, other, learn } = my.decisions;
  const mark = (m: { label: string; action: string } | null) => (m ? `${m.label}, ${t(m.action === "mask" ? "verify:myMasked" : "verify:myVisible")}` : t("verify:mapUnmarked"));
  return (
    <>
      <Card className="sorot-on-label" style={{ background: "var(--sorot-active)" }}>
        <h2 style={{ fontSize: "28px" }}>
          {my.waiting > 0 ? t("verify:myBatchLeft", { count: num(my.waiting) }) : t(done === 0 ? "verify:batchFirst" : "verify:myBatchNew")}
        </h2>
        <p style={{ margin: "4px 0 14px" }}>{done === 0 ? t("verify:batchFirstBody") : t("verify:mine", { count: num(done) })}</p>
        <Button variant="ink" onClick={() => setRoute("work")}>
          {t(my.waiting > 0 && done > 0 ? "verify:myContinue" : "verify:startWork")}
        </Button>
      </Card>
      {replies > 0 && (
        <Card>
          <button
            type="button"
            className="sorot-link"
            onClick={() => {
              openReviewAt("discuss");
              setRoute("review");
            }}
          >
            {t("verify:myReplies", { count: replies })}
          </button>
        </Card>
      )}
      {done === 0 ? (
        <Card>
          <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("verify:howTitle")}</h2>
          <ol style={{ listStyle: "decimal", paddingLeft: "20px", display: "grid", gap: "8px" }}>
            <li>{t("verify:how1")}</li>
            <li>{t("verify:how2")}</li>
            <li>{t("verify:how3")}</li>
          </ol>
        </Card>
      ) : (
        <div className="sorot-two">
          <Card>
            <h2 style={{ fontSize: "18px", marginBottom: "4px" }}>{t("verify:myFinds")}</h2>
            <p className="sorot-muted" style={{ marginBottom: "10px" }}>{t("verify:myFindsHint", { count: num(clean), total: num(done) })}</p>
            {found.length === 0 && <p>{t("verify:myFindsNone")}</p>}
            {found.map((k) => (
              <div key={k} className="sorot-bar-row">
                <span>{t(`verify:find.${k}`)}</span>
                <span className="sorot-track" aria-hidden="true">
                  <span style={{ width: `${(100 * my.finds[k]) / most}%`, background: "var(--sorot-label-3)" }} />
                </span>
                <strong>{num(my.finds[k])}</strong>
              </div>
            ))}
          </Card>
          <DailyChecks hours={my.hours} />
        </div>
      )}
      {same + other > 0 && (
        <Card>
          <h2 style={{ fontSize: "18px", marginBottom: "4px" }}>{t("verify:myDecisions")}</h2>
          <p>{t("verify:myDecisionsSum", { same: num(same), other: num(other) })}</p>
          {learn.map((x, i) => (
            <div key={i} className="sorot-row-answer" style={{ marginTop: "12px" }}>
              <p className="sorot-clamp" style={{ overflowWrap: "anywhere" }}>{x.text}</p>
              {x.differences.map((d, j) => (
                <p key={j} style={{ fontSize: "14px", overflowWrap: "anywhere" }}>
                  <q className="sorot-quote">{d.text}</q> {mark(d.a) === mark(d.b) ? t("verify:myEdges") : t("verify:myVersus", { mine: mark(d.a), final: mark(d.b) })}
                </p>
              ))}
            </div>
          ))}
        </Card>
      )}
      <Pipeline data={data} />
    </>
  );
}

function Pipeline({ data }: { data: Summary }) {
  const { t } = useTranslation();
  return (
    <Card>
      <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t(data.team ? "verify:progressTitle" : "verify:myTeam")}</h2>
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
          <Button variant="primary" onClick={() => setRoute("work")}>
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
