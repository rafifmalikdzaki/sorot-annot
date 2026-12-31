import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { PiiDifference, PiiDisagreement } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";
import { useLoaded } from "./useLoaded";
import { verifyCall, type DisagreementMap, type MapPair } from "./api";

const PER_LINE = 25;
const SERIOUS: PiiDisagreement[] = ["label", "mark", "boundary", "answer"];

interface Cell {
  id: string;
  number: number;
  guideline: number;
  kind: PiiDisagreement;
  worst: MapPair | undefined;
  pairs: MapPair[];
}

/** One square per row that several people checked, in the order the checks were finished. */
export function VerifyMap({ onInk }: { onInk: (id: string) => void }) {
  const { t } = useTranslation();
  const labelSets = useAppStore((s) => s.labelSets);
  const { data, failed, reload } = useLoaded<DisagreementMap>("/map", 30_000);
  const [pair, setPair] = useState("");
  const [picked, setPicked] = useState<string | null>(null);


  const colors = useMemo(
    () => new Map((labelSets[labelSets.length - 1]?.labels ?? []).map((l) => [l.name, l.color])),
    [labelSets]
  );
  const pairs = useMemo(() => [...new Set((data?.rows ?? []).flatMap((r) => r.pairs.map((p) => `${p.a}-${p.b}`)))].sort(), [data]);
  const cells = useMemo(() => {
    const shown = (data?.rows ?? [])
      .map((r) => ({ ...r, pairs: r.pairs.filter((p) => !pair || pair === `${p.a}-${p.b}`) }))
      .filter((r) => r.pairs.length > 0);
    return shown.map((r, i): Cell => {
      const kind = SERIOUS.find((k) => r.pairs.some((p) => p.kind === k)) ?? "agree";
      return { id: r.id, number: i + 1, guideline: r.guideline, kind, pairs: r.pairs, worst: r.pairs.find((p) => p.kind === kind) };
    });
  }, [data, pair]);

  if (failed && !data) {
    return (
      <Card role="alert">
        <p style={{ marginBottom: "8px" }}>{t("verify:loadFailed")}</p>
        <Button onClick={() => void reload()}>{t("verify:retry")}</Button>
      </Card>
    );
  }
  if (!data) return <Card>{t("verify:loading")}</Card>;
  if (data.rows.length === 0) {
    return (
      <Card>
        <h2 style={{ fontSize: "18px", marginBottom: "6px" }}>{t("verify:mapEmpty")}</h2>
        <p>{t("verify:mapEmptyBody")}</p>
      </Card>
    );
  }

  const differing = cells.filter((c) => c.kind !== "agree");
  const current = differing.find((c) => c.id === picked) ?? differing[0];
  // A new guideline starts a new line, so its effect is not blended into the lines before it.
  const lines: Cell[][] = [];
  for (const cell of cells) {
    const last = lines.at(-1);
    if (last && last.length < PER_LINE && last[0]!.guideline === cell.guideline) last.push(cell);
    else lines.push([cell]);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        <h2 style={{ fontSize: "20px" }}>{t("verify:mapTitle", { count: differing.length, total: cells.length })}</h2>
        {pairs.length > 1 && (
          <select
            className="sorot-input"
            style={{ width: "auto", maxWidth: "100%" }}
            aria-label={t("verify:mapPair")}
            value={pair}
            onChange={(e) => setPair(e.target.value)}
          >
            <option value="">{t("verify:mapEveryone")}</option>
            {pairs.map((p) => {
              const [a, b] = p.split("-").map(Number);
              return (
                <option key={p} value={p}>
                  {t("verify:mapPairOf", { a: data.people[a!], b: data.people[b!] })}
                </option>
              );
            })}
          </select>
        )}
      </div>
      <div className="sorot-verify-grid">
        <Card>
          <div className="sorot-map">
            {lines.map((line, i) => {
              const off = line.filter((c) => c.kind !== "agree").length;
              const percent = Math.round((100 * off) / line.length);
              const changed = i > 0 && lines[i - 1]![0]!.guideline !== line[0]!.guideline;
              return (
                <div key={line[0]!.id}>
                  {changed && <p className="sorot-map-guideline">{t("verify:mapGuideline", { version: line[0]!.guideline })}</p>}
                  <div className="sorot-map-line">
                    <span className="sorot-map-range">
                      {line[0]!.number}-{line.at(-1)!.number}
                    </span>
                    <span className="sorot-map-cells">
                      {line.map((c) => (
                        <MapCell key={c.id} cell={c} colors={colors} selected={c.id === current?.id} onPick={() => setPicked(c.id)} />
                      ))}
                    </span>
                    <span className="sorot-map-share">
                      <span aria-hidden="true" style={{ width: `${percent * 0.4}px` }} />
                      {percent}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
          <ul className="sorot-map-legend">
            {(["agree", ...SERIOUS] as const).map((k) => (
              <li key={k}>
                <span className="sorot-map-cell" data-kind={k} aria-hidden="true">
                  {k === "label" ? "A" : k === "mark" ? "A" : k === "answer" ? "≠" : ""}
                  {k === "label" && <span>B</span>}
                  {k === "mark" && <span>–</span>}
                </span>
                {t(`verify:mapKind.${k}`)}
              </li>
            ))}
          </ul>
        </Card>
        <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
          {current && <RowDetail key={current.id} cell={current} people={data.people} onInk={() => onInk(current.id)} />}
          <Confusions cells={differing} colors={colors} />
        </div>
      </div>
    </div>
  );
}

const initial = (side: PiiDifference["a"]) => side?.label[0] ?? "–";

function MapCell(props: { cell: Cell; colors: Map<string, string>; selected: boolean; onPick: () => void }) {
  const { t } = useTranslation();
  const { cell, colors } = props;
  if (cell.kind === "agree") return <span className="sorot-map-cell" data-kind="agree" />;
  const d =
    cell.kind === "label"
      ? cell.worst?.differences.find((x) => x.a && x.b && x.a.label !== x.b.label)
      : cell.worst?.differences.find((x) => !x.a || !x.b || x.a.action !== x.b.action);
  const letters = (cell.kind === "label" || cell.kind === "mark") && d;
  const paint = (side: PiiDifference["a"]) => ({
    background: side && side.action === "mask" ? (colors.get(side.label) ?? "var(--sorot-active)") : "var(--sorot-surface)",
    color: side && side.action === "mask" ? "var(--sorot-on-label)" : "var(--sorot-ink)"
  });
  return (
    <button
      type="button"
      className="sorot-map-cell"
      data-kind={cell.kind}
      aria-pressed={props.selected}
      aria-label={t("verify:mapCell", { number: cell.number, kind: t(`verify:mapKind.${cell.kind}`) })}
      onClick={props.onPick}
    >
      {letters ? (
        <>
          <span style={paint(d.a)}>{initial(d.a)}</span>
          <span style={paint(d.b)}>{initial(d.b)}</span>
        </>
      ) : (
        cell.kind === "answer" && "≠"
      )}
    </button>
  );
}

function RowDetail({ cell, people, onInk }: { cell: Cell; people: string[]; onInk: () => void }) {
  const { t } = useTranslation();
  const [row, setRow] = useState<{ externalId: string | null; text: string } | null>(null);
  useEffect(() => {
    let live = true;
    verifyCall<{ externalId: string | null; text: string }>(`/items/${cell.id}`).then(
      (r) => live && setRow(r),
      () => {}
    );
    return () => {
      live = false;
    };
  }, [cell.id]);
  const say = (side: PiiDifference["a"]) => (side ? `${side.label} · ${t(`verify:${side.action}`)}` : t("verify:mapUnmarked"));
  return (
    <Card>
      <h3 style={{ fontSize: "16px" }}>{t("verify:mapRow", { number: cell.number })}</h3>
      <p style={{ fontSize: "13px", minHeight: "18px" }}>{row?.externalId}</p>
      <p style={{ margin: "6px 0 10px", overflowWrap: "anywhere" }}>{row?.text}</p>
      {cell.pairs
        .filter((p) => p.kind !== "agree")
        .map((p) => (
          <div key={`${p.a}-${p.b}`} style={{ borderTop: "1px solid var(--sorot-border)", padding: "8px 0", fontSize: "14px" }}>
            {p.differences.map((d, i) => (
              <div key={i} style={{ marginBottom: "6px", overflowWrap: "anywhere" }}>
                <strong>“{d.text}”</strong>
                <br />
                {people[p.a]}: {say(d.a)}
                <br />
                {people[p.b]}: {say(d.b)}
              </div>
            ))}
            {p.differences.length === 0 && <p>{t("verify:mapVerdicts", { a: people[p.a], b: people[p.b] })}</p>}
          </div>
        ))}
      <Button variant="ink" onClick={onInk}>
        {t("verify:seeInk")}
      </Button>
    </Card>
  );
}

/** Which labels get mistaken for each other, most common first. */
function Confusions({ cells, colors }: { cells: Cell[]; colors: Map<string, string> }) {
  const { t } = useTranslation();
  const counts = new Map<string, number>();
  for (const cell of cells) {
    const seen = new Set<string>();
    for (const d of cell.pairs.flatMap((p) => p.differences)) {
      if (d.a && d.b && d.a.label !== d.b.label) seen.add([d.a.label, d.b.label].sort().join(" "));
    }
    for (const key of seen) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const top = [...counts].sort((x, y) => y[1] - x[1]).slice(0, 5);
  if (top.length === 0) return null;
  return (
    <Card>
      <h3 style={{ fontSize: "16px", marginBottom: "8px" }}>{t("verify:mapConfused")}</h3>
      {top.map(([key, n]) => (
        <div key={key} style={{ marginBottom: "10px", fontSize: "13px", overflowWrap: "anywhere" }}>
          <div style={{ display: "flex", justifyContent: "space-between", gap: "8px" }}>
            <span>{key.split(" ").join(", ")}</span>
            <strong>{t("verify:checked", { count: n })}</strong>
          </div>
          {key.split(" ").map((label) => (
            <div key={label} aria-hidden="true" style={{ height: "5px", width: `${(100 * n) / top[0]![1]}%`, background: colors.get(label) }} />
          ))}
        </div>
      ))}
    </Card>
  );
}
