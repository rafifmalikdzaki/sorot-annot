import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@sorot/i18n";
import type { Project } from "@sorot/core";
import { krippendorffAlpha } from "@sorot/metrics";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { verifyCall, verifyUrl, type Agreement, type RowState, type RowSummary, type Summary, type Votes } from "./api";

function useLoaded<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(async () => {
    setFailed(false);
    try {
      setData(await verifyCall<T>(path));
    } catch {
      setFailed(true);
    }
  }, [path]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, failed, reload };
}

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

const STATE_COLOR: Record<RowState, string> = {
  verified: "var(--sorot-label-1)",
  decision: "var(--sorot-unsure)",
  open: "var(--sorot-paper)"
};

export function VerifyHome() {
  const { t } = useTranslation();
  const { projects, activeProjectId, selectProject, setRoute, locale } = useAppStore();
  const { data, failed, reload } = useLoaded<Summary>("/summary");
  const [notice, setNotice] = useState<string | null>(null);
  const num = (n: number) => formatNumber(n, locale);

  const release = async (userId: string) => {
    try {
      const res = await verifyCall<{ released: number }>("/release", { userId });
      setNotice(t("verify:released", { count: res.released }));
      await reload();
    } catch {
      setNotice(t("verify:errors.unknown"));
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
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
      {!data ? (
        <Waiting failed={failed} onRetry={() => void reload()} />
      ) : (
        <>
          <Card style={{ background: "var(--sorot-active)" }}>
            <h2 style={{ fontSize: "24px" }}>{t("verify:left", { count: num(data.open) })}</h2>
            <p style={{ margin: "4px 0 14px" }}>{t("verify:mine", { count: num(data.mine) })}</p>
            <Button variant="ink" onClick={() => setRoute("work")}>
              {t("verify:startWork")}
            </Button>
          </Card>
          <Card>
            <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("verify:progressTitle")}</h2>
            <div aria-hidden="true" className="sorot-verify-bar">
              {(["verified", "decision", "open"] as const).map((s) => (
                <span key={s} style={{ flexGrow: data[s], background: STATE_COLOR[s] }} />
              ))}
            </div>
            <dl className="sorot-verify-stats">
              {(["verified", "decision", "open"] as const).map((s) => (
                <div key={s}>
                  <dt>{t(`verify:${s}`)}</dt>
                  <dd>{num(data[s])}</dd>
                </div>
              ))}
            </dl>
            <p>{t("verify:signOffNow", { count: data.minReviewers })}</p>
            {data.test.total > 0 && (
              <p>{t("verify:testSplit", { done: num(data.test.verified), total: num(data.test.total) })}</p>
            )}
          </Card>
          {data.people.length > 0 && (
            <Card>
              <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("verify:people")}</h2>
              {data.people.map((p) => (
                <div key={p.id} style={{ display: "flex", gap: "12px", alignItems: "center", padding: "6px 0" }}>
                  <strong style={{ flex: 1 }}>{p.name}</strong>
                  <span>{t("verify:checked", { count: num(p.n) })}</span>
                  <Button onClick={() => void release(p.id)}>{t("verify:release")}</Button>
                </div>
              ))}
              {notice && <p role="status">{notice}</p>}
            </Card>
          )}
        </>
      )}
    </div>
  );
}

export function VerifyItems() {
  const { t } = useTranslation();
  const [rows, setRows] = useState<RowSummary[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [state, setState] = useState<RowState | "">("");
  const [failed, setFailed] = useState(false);

  const load = useCallback(
    async (after: number | null, isCurrent: () => boolean = () => true) => {
      const params = new URLSearchParams({ q: search, state, ...(after === null ? {} : { after: String(after) }) });
      try {
        const res = await verifyCall<{ items: RowSummary[]; next: number | null }>(`/items?${params}`);
        if (!isCurrent()) return;
        setFailed(false);
        setRows((prev) => (after === null ? res.items : [...(prev ?? []), ...res.items]));
        setNext(res.next);
      } catch {
        if (isCurrent()) setFailed(true);
      }
    },
    [search, state]
  );
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => void load(null, () => current), 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [load]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h1 style={{ fontSize: "26px" }}>{t("verify:itemsTitle")}</h1>
      <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
        <input
          className="sorot-input"
          style={{ flex: "1 1 240px", width: "auto" }}
          placeholder={t("verify:search")}
          aria-label={t("verify:search")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select
          className="sorot-input"
          style={{ width: "auto" }}
          aria-label={t("verify:status")}
          value={state}
          onChange={(e) => setState(e.target.value as RowState | "")}
        >
          <option value="">{t("verify:allStates")}</option>
          {(["open", "decision", "verified"] as const).map((s) => (
            <option key={s} value={s}>
              {t(`verify:${s}`)}
            </option>
          ))}
        </select>
      </div>
      {!rows || failed ? (
        <Waiting failed={failed} onRetry={() => void load(null)} />
      ) : (
        <Card>
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "14px" }}>
              <thead>
                <tr style={{ textAlign: "left", borderBottom: "2px solid var(--sorot-ink)" }}>
                  <th style={{ padding: "8px" }}>{t("verify:record")}</th>
                  <th style={{ padding: "8px" }}>{t("verify:sentence")}</th>
                  <th style={{ padding: "8px" }}>{t("verify:status")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} style={{ borderBottom: "1px solid var(--sorot-border)", verticalAlign: "top" }}>
                    <td style={{ padding: "8px", fontSize: "12px" }}>
                      {r.externalId}
                      <br />
                      {r.split}
                    </td>
                    <td style={{ padding: "8px", overflowWrap: "anywhere" }}>{r.text}</td>
                    <td style={{ padding: "8px" }}>
                      <Badge bg={STATE_COLOR[r.state]}>{t(`verify:${r.state}`)}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {next !== null && (
            <div style={{ marginTop: "12px" }}>
              <Button onClick={() => void load(next)}>{t("verify:decisionsMore")}</Button>
            </div>
          )}
        </Card>
      )}
    </div>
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
