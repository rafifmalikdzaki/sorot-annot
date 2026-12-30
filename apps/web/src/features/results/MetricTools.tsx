import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@sorot/i18n";
import { cohenKappa, gwetAC1, krippendorffAlpha, pabak, percentAgreement, type MetricValue } from "@sorot/metrics";
import { useAppStore } from "../../app/store";
import { Card } from "../../ui/primitives";

/** How often one person answered a where the other answered b. */
type LabelPairs = Array<{ a: string; b: string; n: number }>;

const EXAMPLES = {
  balanced: [[80, 3, 4], [4, 58, 4], [4, 6, 37]],
  skewed: [[180, 4, 3], [5, 3, 1], [3, 0, 1]],
  single: [[200, 0, 0], [0, 0, 0], [0, 0, 0]]
} as const;
type Source = "project" | keyof typeof EXAMPLES;
const MAX_LABELS = 8;

/** The most used labels as a square table; the rest are counted together. */
function projectTable(labels: LabelPairs, other: string) {
  const uses = new Map<string, number>();
  for (const { a, b, n } of labels) for (const x of [a, b]) uses.set(x, (uses.get(x) ?? 0) + n);
  const ranked = [...uses].sort((x, y) => y[1] - x[1]).map(([name]) => name);
  const names = ranked.length > MAX_LABELS ? [...ranked.slice(0, MAX_LABELS - 1), other] : ranked;
  const at = (name: string) => (names.includes(name) ? names.indexOf(name) : names.length - 1);
  const cells = names.map(() => names.map(() => 0));
  for (const { a, b, n } of labels) cells[at(a)]![at(b)]! += n;
  return { names, cells };
}

export function MetricCalculator({ answers }: { answers: ReadonlyArray<{ A: string; B: string }> }) {
  const { t } = useTranslation();
  const locale = useAppStore((s) => s.locale);
  const [source, setSource] = useState<Source>("project");
  const [edited, setEdited] = useState<number[][]>([]);
  const labels = answers.map(({ A, B }) => ({ a: A, b: B, n: 1 }));
  const project = projectTable(labels, t("metrics:other"));
  const own = source === "project";
  const names = own ? project.names : ["A", "B", "C"].map((x) => t("metrics:exampleLabel", { name: x }));
  const cells = own ? project.cells : edited;

  // The metrics come from the original labels, not from the shortened table.
  const pairs = own
    ? labels.flatMap(({ a, b, n }) => Array.from({ length: n }, () => [a, b]))
    : cells.flatMap((row, i) => row.flatMap((n, j) => Array.from({ length: n }, () => [names[i]!, names[j]!])));
  const a = pairs.map((p) => p[0]!);
  const b = pairs.map((p) => p[1]!);
  const results: Array<[string, MetricValue]> = [
    ["percent", percentAgreement(a, b)],
    ["cohen", cohenKappa(a, b)],
    ["alpha", krippendorffAlpha(pairs)],
    ["ac1", gwetAC1(a, b)],
    ["pabak", pabak(a, b)]
  ];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h1 style={{ fontSize: "24px" }}>{t("metrics:calculatorTitle")}</h1>
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
        {(["project", "balanced", "skewed", "single"] as const).map((k) => (
          <button
            key={k}
            type="button"
            className="sorot-pill"
            aria-pressed={source === k}
            onClick={() => {
              setSource(k);
              if (k !== "project") setEdited(EXAMPLES[k].map((row) => [...row]));
            }}
          >
            {t(`metrics:source.${k}`)}
          </button>
        ))}
      </div>
      <div className="sorot-two">
        <Card>
          <h2 style={{ fontSize: "17px", marginBottom: "10px" }}>{t("metrics:tableTitle")}</h2>
          {pairs.length === 0 && own ? (
            <p>{t("metrics:tableEmpty")}</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table className="sorot-matrix">
                <thead>
                  <tr>
                    <td />
                    {names.map((n) => (
                      <th key={n} scope="col">
                        {n}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {cells.map((row, i) => (
                    <tr key={names[i]}>
                      <th scope="row">{names[i]}</th>
                      {row.map((n, j) => (
                        <td key={names[j]} data-agree={i === j}>
                          {own ? (
                            formatNumber(n, locale)
                          ) : (
                            <input
                              type="number"
                              min={0}
                              max={5000}
                              aria-label={t("metrics:cell", { a: names[i], b: names[j] })}
                              value={n}
                              onChange={(e) => {
                                const next = Math.min(5000, Math.max(0, Math.trunc(Number(e.target.value)) || 0));
                                setEdited(cells.map((r, y) => r.map((v, x) => (y === i && x === j ? next : v))));
                              }}
                            />
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="sorot-muted" style={{ marginTop: "10px" }}>
            {t(own ? "metrics:projectNote" : "metrics:exampleNote", { count: formatNumber(pairs.length, locale) })}
          </p>
        </Card>
        <Card>
          {results.map(([key, m]) => (
            <div key={key} className="sorot-metric">
              <span>
                <strong>{t(`metrics:name.${key}`)}</strong>
                <small>{t(`metrics:about.${key}`)}</small>
              </span>
              <b>
                {m.defined
                  ? formatNumber(m.value, locale, key === "percent" ? { style: "percent" } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })
                  : "—"}
              </b>
            </div>
          ))}
          {results.some(([, m]) => !m.defined) && pairs.length > 0 && <p className="sorot-muted">{t("metrics:undefinedNote")}</p>}
        </Card>
      </div>
    </div>
  );
}

const KINDS = ["category", "score", "number", "highlight", "area"] as const;
const GUIDE = ["cohen", "weighted", "fleiss", "alpha", "ac1", "spanF1", "iou", "icc", "cer", "f1"] as const;

/** Which number suits this kind of label, this many people, and this much missing data. */
function recommend(kind: (typeof KINDS)[number], many: boolean, gaps: boolean): { use: string; also: string } {
  if (kind === "highlight") return { use: "spanF1", also: "alpha" };
  if (kind === "area") return { use: "iou", also: "f1" };
  if (kind === "number") return gaps ? { use: "alpha", also: "icc" } : { use: "icc", also: "alpha" };
  if (gaps) return { use: "alpha", also: kind === "category" ? "ac1" : "weighted" };
  if (kind === "score") return many ? { use: "alpha", also: "icc" } : { use: "weighted", also: "alpha" };
  return many ? { use: "fleiss", also: "alpha" } : { use: "cohen", also: "ac1" };
}

export function MetricPicker() {
  const { t } = useTranslation();
  const [kind, setKind] = useState<(typeof KINDS)[number]>("highlight");
  const [many, setMany] = useState(false);
  const [gaps, setGaps] = useState(false);
  const { use, also } = recommend(kind, many, gaps);
  const question = (name: string, options: Array<{ key: string; on: boolean; pick: () => void }>) => (
    <div role="group" aria-label={t(`metrics:ask.${name}`)} className="sorot-question">
      <span>{t(`metrics:ask.${name}`)}</span>
      {options.map((o) => (
        <button key={o.key} type="button" className="sorot-pill" aria-pressed={o.on} onClick={o.pick}>
          {t(`metrics:option.${o.key}`)}
        </button>
      ))}
    </div>
  );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h1 style={{ fontSize: "24px" }}>{t("metrics:pickerTitle")}</h1>
      {question("kind", KINDS.map((k) => ({ key: k, on: kind === k, pick: () => setKind(k) })))}
      {question("people", [
        { key: "two", on: !many, pick: () => setMany(false) },
        { key: "many", on: many, pick: () => setMany(true) }
      ])}
      {question("gaps", [
        { key: "full", on: !gaps, pick: () => setGaps(false) },
        { key: "missing", on: gaps, pick: () => setGaps(true) }
      ])}
      <Card className="sorot-answer">
        <div>
          <small>{t("metrics:useThis")}</small>
          <p className="sorot-brand-mark">{t(`metrics:name.${use}`)}</p>
          <p>{t(`metrics:guide.${use}.for`)}</p>
        </div>
        <div>
          <small>{t("metrics:alongside")}</small>
          <p>
            <strong>{t(`metrics:name.${also}`)}</strong>
          </p>
          <p>{t(`metrics:guide.${also}.for`)}</p>
        </div>
        <div>
          <small>{t("metrics:notAlone")}</small>
          <p>
            <s>{t("metrics:name.percent")}</s>
          </p>
          <p>{t("metrics:about.percent")}</p>
        </div>
      </Card>
      <h2 style={{ fontSize: "20px" }}>{t("metrics:guideTitle")}</h2>
      <Card className="sorot-flush">
        <div style={{ overflowX: "auto" }}>
          <table className="sorot-table sorot-plain">
            <thead>
              <tr>
                {(["metric", "for", "how", "careful"] as const).map((k) => (
                  <th key={k} scope="col">
                    {t(`metrics:column.${k}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {GUIDE.map((k) => (
                <tr key={k}>
                  <td>
                    <strong>{t(`metrics:name.${k}`)}</strong>
                  </td>
                  <td>{t(`metrics:guide.${k}.for`)}</td>
                  <td>{t(`metrics:guide.${k}.how`)}</td>
                  <td>{t(`metrics:guide.${k}.careful`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <p className="sorot-muted">{t("metrics:reading")}</p>
    </div>
  );
}
