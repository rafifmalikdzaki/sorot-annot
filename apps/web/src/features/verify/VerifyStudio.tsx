import { useDeferredValue, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@sorot/i18n";
import { createId, type MetricDefinition, type Project } from "@sorot/core";
import { FormulaError, evaluateByGroup, type FormulaRow, type GroupValue } from "@sorot/metrics";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";
import { errorKey, verifyCall } from "./api";
import { useLoaded } from "./useLoaded";

type Language = "lod" | "latex";
const MIN_ROWS = 20;
const COLUMNS = ["beda", "jenis", "detik", "A", "B", "masker_A", "masker_B", "kalimat_A", "kalimat_B", "guideline", "bagian"] as const;

const EXAMPLES: Record<Language, ReadonlyArray<{ key: string; source: string }>> = {
  lod: [
    { key: "gap", source: "AVG([beda]) - {FIXED : AVG([beda])}" },
    { key: "share", source: "AVG([beda])" },
    { key: "kappaMask", source: "KAPPA([masker_A], [masker_B])" },
    { key: "alphaSentence", source: "ALPHA([kalimat_A], [kalimat_B])" },
    { key: "slow", source: "SUM([detik] * [beda]) / SUM([beda])" },
    { key: "cost", source: 'AVG(IF [jenis] == "mark" THEN 3 ELSE IF [jenis] == "label" THEN 2 ELSE [beda] END END)' }
  ],
  latex: [
    { key: "kappa", source: "\\kappa" },
    { key: "alpha", source: "\\alpha" },
    { key: "share", source: "\\bar{beda}" },
    { key: "perSecond", source: "\\frac{\\bar{beda}}{\\bar{detik}}" }
  ]
};
const SNIPPETS = [
  "{FIXED [guideline] : AVG([beda])}", "KAPPA([A], [B])", "AC1([A], [B])", "PABAK([A], [B])", "ALPHA([A], [B])", "FLEISS([A], [B])", "MEDIAN([detik])", "IF [beda] == 1 THEN 1 ELSE 0 END"
];

/** Invented rows, so formulas can be tried before enough rows are shared. */
const SAMPLE: FormulaRow[] = Array.from({ length: 200 }, (_, i) => {
  const second = i >= 100;
  const beda = i % 100 < (second ? 9 : 37) ? 1 : 0;
  const a = i % 3 === 0 ? "changed" : "clean";
  const no = i % 5 === 0;
  return {
    beda,
    jenis: beda ? (["mark", "label", "boundary"] as const)[i % 3]! : "agree",
    detik: 14 + ((i * 7) % 23) + beda * 9,
    A: a,
    B: beda ? (a === "clean" ? "changed" : "clean") : a,
    masker_A: a === "clean" ? "yes" : "no",
    masker_B: (a === "clean") === (beda === 0) ? "yes" : "no",
    kalimat_A: no ? "no" : "yes",
    kalimat_B: no && i % 2 === 0 ? "no" : "yes",
    guideline: second ? "v2" : "v1",
    bagian: i % 4 === 0 ? "test" : "train"
  };
});

function Chart({ groups, name }: { groups: GroupValue[]; name: (raw: string) => string }) {
  const { t } = useTranslation();
  const locale = useAppStore((s) => s.locale);
  const num = (n: number) => formatNumber(n, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const points = groups.flatMap((g) => [...(g.range ?? []), ...(typeof g.result.value === "number" && g.result.defined ? [g.result.value] : [])]);
  let low = Math.min(...points);
  let high = Math.max(...points);
  if (low === high) [low, high] = [low - 0.5, high + 0.5];
  const at = (n: number) => `${(100 * (n - low)) / (high - low)}%`;
  return (
    <div>
      {groups.map((g) => {
        const value = g.result.defined && typeof g.result.value === "number" ? g.result.value : null;
        return (
          <div key={g.name} className="sorot-range-row">
            <span>
              <strong>{name(g.name)}</strong>
              <small>{t(g.n < MIN_ROWS ? "studio:fewRows" : "studio:rows", { count: g.n })}</small>
            </span>
            <span className="sorot-range" aria-hidden="true">
              {low < 0 && high > 0 && <i data-zero style={{ left: at(0) }} />}
              {g.range && <i data-range style={{ left: at(g.range[0]), right: `calc(100% - ${at(g.range[1])})` }} />}
              {value !== null && <i data-dot style={{ left: at(value) }} />}
            </span>
            <strong className="sorot-range-value" title={g.range ? t("studio:between", { low: num(g.range[0]), high: num(g.range[1]) }) : undefined}>
              {value === null ? "—" : num(value)}
            </strong>
          </div>
        );
      })}
      {points.length > 0 && (
        <p className="sorot-range-ends">
          <span>{num(low)}</span>
          <span>{num(high)}</span>
        </p>
      )}
      {groups.some((g) => !g.result.defined) && <p>{t("studio:noValue")}</p>}
      <p className="sorot-muted">{t("studio:legend")}</p>
    </div>
  );
}

/** Organizers write their own measure and see it for every group, with how sure it is. */
export function VerifyStudio() {
  const { t } = useTranslation();
  const { projects, activeProjectId } = useAppStore();
  const saved = projects.find((p) => p.id === activeProjectId)?.formulas ?? [];
  const { data, failed } = useLoaded<{ rows: FormulaRow[]; tags: string[] }>("/pairs");
  const [language, setLanguage] = useState<Language>("lod");
  const [source, setSource] = useState(EXAMPLES.lod[0]!.source);
  const [title, setTitle] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [by, setBy] = useState<string | null>("guideline");
  const [wantsProject, setWantsProject] = useState<boolean | null>(null);
  const [removed, setRemoved] = useState<MetricDefinition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  const enough = (data?.rows.length ?? 0) >= MIN_ROWS;
  const useProject = enough && wantsProject !== false;
  const rows = useProject ? data!.rows : SAMPLE;
  const tags = useProject ? data!.tags : [];
  const columns = [...COLUMNS, ...tags];
  const columnKey = columns.join("|");
  const settled = useDeferredValue(source);
  const result = useMemo(() => {
    if (!settled.trim()) return null;
    try {
      return { groups: evaluateByGroup(settled, rows, columnKey.split("|"), { language, by }) };
    } catch (err) {
      return { problem: err instanceof FormulaError ? err.message : String(err) };
    }
  }, [settled, rows, columnKey, language, by]);

  const start = (key: string, next: string, lang: Language) => {
    setLanguage(lang);
    setSource(next);
    setTitle(key);
    setOpenId(null);
    setError(null);
  };
  const insert = (text: string) => {
    const el = box.current;
    const from = el?.selectionStart ?? source.length;
    const to = el?.selectionEnd ?? source.length;
    setSource(source.slice(0, from) + text + source.slice(to));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(from + text.length, from + text.length);
    });
  };
  const send = async (body: { formula: MetricDefinition } | { remove: string }) => {
    setError(null);
    try {
      const { project } = await verifyCall<{ project: Project }>("/formulas", body);
      useAppStore.setState((s) => ({ projects: s.projects.map((p) => (p.id === project.id ? project : p)) }));
      return true;
    } catch (err) {
      setError(t(errorKey(err)));
      return false;
    }
  };
  const save = async () => {
    const id = openId ?? createId();
    if (await send({ formula: { id, projectId: activeProjectId!, name: title.trim(), language, source, view: {} } })) setOpenId(id);
  };
  const splits = [null, "guideline", "bagian", ...tags];
  const splitName = (k: string | null) => (k === null ? t("studio:by.all") : k.startsWith("tag_") ? k.slice(4).replaceAll("_", " ") : t(`studio:by.${k}`));

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: "10px", flexWrap: "wrap", alignItems: "center" }}>
        <h1 style={{ fontSize: "26px" }}>{t("studio:title")}</h1>
        <div style={{ display: "flex", gap: "8px" }}>
          {(["lod", "latex"] as const).map((k) => (
            <Button key={k} variant={language === k ? "primary" : "default"} aria-pressed={language === k} onClick={() => k !== language && start("", EXAMPLES[k][0]!.source, k)}>
              {t(`studio:language.${k}`)}
            </Button>
          ))}
        </div>
      </div>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
        <span style={{ fontSize: "13px" }}>{t("studio:startFrom")}</span>
        {EXAMPLES[language].map((x) => (
          <button key={x.key} type="button" className="sorot-pill" aria-pressed={source === x.source} onClick={() => start(t(`studio:example.${x.key}`), x.source, language)}>
            {t(`studio:example.${x.key}`)}
          </button>
        ))}
      </div>
      <div className="sorot-verify-grid">
        <Card>
          <label style={{ fontWeight: 600, display: "block" }}>
            {t("studio:name")}
            <input className="sorot-input" style={{ marginTop: "6px", fontWeight: 400 }} maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label style={{ fontWeight: 600, display: "block", marginTop: "12px" }}>
            {t("studio:formula")}
            <textarea
              ref={box}
              className="sorot-input sorot-code"
              rows={4}
              maxLength={4000}
              spellCheck={false}
              style={{ marginTop: "6px", fontWeight: 400 }}
              value={source}
              onChange={(e) => setSource(e.target.value)}
            />
          </label>
          {result && "problem" in result && (
            <p role="alert" style={{ marginTop: "8px", overflowWrap: "anywhere" }}>
              <strong>{t("studio:problem")}</strong> <code lang="en">{result.problem}</code>
            </p>
          )}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", margin: "12px 0" }}>
            <Button variant="ink" disabled={!title.trim() || !source.trim() || !result || "problem" in result} onClick={() => void save()}>
              {t(openId ? "studio:saveAgain" : "studio:save")}
            </Button>
          </div>
          {error && <p role="alert" style={{ fontWeight: 600 }}>{error}</p>}
          {language === "lod" && (
            <>
              <p className="sorot-muted">{t("studio:fixedHint")}</p>
              <p style={{ fontWeight: 600, margin: "10px 0 6px" }}>{t("studio:insert")}</p>
              <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
                {[...columns.map((c) => `[${c}]`), ...SNIPPETS].map((x) => (
                  <button key={x} type="button" className="sorot-snippet" onClick={() => insert(x)}>
                    {x}
                  </button>
                ))}
              </div>
            </>
          )}
          <details style={{ marginTop: "12px" }}>
            <summary style={{ cursor: "pointer", fontWeight: 600 }}>{t("studio:columnsTitle")}</summary>
            <dl className="sorot-columns">
              {COLUMNS.map((c) => (
                <div key={c}>
                  <dt>{c}</dt>
                  <dd>{t(`studio:column.${c}`)}</dd>
                </div>
              ))}
            </dl>
          </details>
        </Card>
        <div style={{ display: "flex", flexDirection: "column", gap: "14px", minWidth: 0 }}>
          <Card>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginBottom: "8px" }}>
              {([true, false] as const).map((k) => (
                <button key={String(k)} type="button" className="sorot-pill" disabled={k && !enough} aria-pressed={useProject === k} onClick={() => setWantsProject(k)}>
                  {t(k ? "studio:projectData" : "studio:sampleData")}
                </button>
              ))}
            </div>
            <p style={{ marginBottom: "10px" }}>
              {failed && !data
                ? t("verify:loadFailed")
                : useProject
                  ? t("studio:usingProject", { count: data!.rows.length })
                  : enough
                    ? t("studio:usingSample")
                    : t("studio:notEnough", { count: data?.rows.length ?? 0, min: MIN_ROWS })}
            </p>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "12px" }} role="group" aria-label={t("studio:splitBy")}>
              <span style={{ fontSize: "13px" }}>{t("studio:splitBy")}</span>
              {splits.map((k) => (
                <button key={k ?? ""} type="button" className="sorot-pill" aria-pressed={by === k} onClick={() => setBy(k)}>
                  {splitName(k)}
                </button>
              ))}
            </div>
            {result && "groups" in result && <Chart groups={result.groups!} name={(raw) => (by === null ? t("studio:by.all") : raw || t("studio:noTag"))} />}
          </Card>
          <Card>
            <h2 style={{ fontSize: "16px", marginBottom: "8px" }}>{t("studio:saved")}</h2>
            {saved.length === 0 && <p>{t("studio:savedNone")}</p>}
            {saved.map((m) => (
              <div key={m.id} style={{ display: "flex", gap: "8px", alignItems: "center", marginBottom: "6px" }}>
                <button
                  type="button"
                  className="sorot-link"
                  style={{ flex: 1, textAlign: "left", overflowWrap: "anywhere" }}
                  onClick={() => {
                    start(m.name, m.source, m.language as Language);
                    setOpenId(m.id);
                  }}
                >
                  {m.name}
                </button>
                <Button
                  aria-label={t("studio:remove", { name: m.name })}
                  onClick={async () => {
                    if (!(await send({ remove: m.id }))) return;
                    setRemoved(m);
                    if (openId === m.id) setOpenId(null);
                  }}
                >
                  ×
                </Button>
              </div>
            ))}
            {removed && (
              <p role="status">
                {t("studio:removed", { name: removed.name })}{" "}
                <button type="button" className="sorot-link" onClick={() => void send({ formula: removed }).then((ok) => ok && setRemoved(null))}>
                  {t("studio:undo")}
                </button>
              </p>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
