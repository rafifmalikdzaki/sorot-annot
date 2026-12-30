import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@sorot/i18n";
import { entitiesKey, toCodePoints, type PiiAnswer } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";
import { formatTime } from "../auth/LoginAndActivity";
import type { DisagreementMap, RowDetail } from "./api";
import { Diff, MarkedText, useLabelColors } from "./RowPanel";
import { useLoaded } from "./useLoaded";

type Answers = RowDetail["answers"];

/** Everyone's marks laid over each other: strong where all agree, pale where only some marked, striped where labels differ. */
function InkText({ text, answers, colors }: { text: string; answers: Answers; colors: Map<string, string> }) {
  const { t } = useTranslation();
  const chars = toCodePoints(text);
  const edges = [...new Set([0, chars.length, ...answers.flatMap((a) => a.answer.entities.flatMap((e) => [e.start, e.end]))])].sort((a, b) => a - b);
  return (
    <>
      {edges.slice(0, -1).map((start, i) => {
        const end = edges[i + 1]!;
        const used = answers.map((a) => a.answer.entities.find((e) => e.start < end && start < e.end));
        const marks = used.filter((e) => e !== undefined);
        const content = chars.slice(start, end).join("");
        if (marks.length === 0) return <span key={start}>{content}</span>;
        const kinds = [...new Set(marks.map((e) => e.label))];
        const color = (label: string) => colors.get(label) ?? "var(--sorot-active)";
        const kind = kinds.length > 1 ? "label" : marks.length < answers.length ? "some" : "all";
        const background =
          kind === "label"
            ? `repeating-linear-gradient(-45deg, ${color(kinds[0]!)} 0 6px, ${color(kinds[1]!)} 6px 12px)`
            : kind === "some"
              ? `color-mix(in srgb, ${color(kinds[0]!)} 45%, white)`
              : color(kinds[0]!);
        const who = answers.map((a, n) => `${a.who}: ${used[n]?.label ?? t("verify:mapUnmarked")}`).join(", ");
        return (
          <mark key={start} className="sorot-ink" data-kind={kind} title={who} style={{ background }}>
            {content}
          </mark>
        );
      })}
    </>
  );
}

function matchF1(a: PiiAnswer, b: PiiAnswer): number {
  const inA = new Set(a.entities.map((e) => entitiesKey([e])));
  const total = a.entities.length + b.entities.length;
  return total === 0 ? 1 : (2 * b.entities.filter((e) => inA.has(entitiesKey([e]))).length) / total;
}

function Versions({ row, colors }: { row: RowDetail; colors: Map<string, string> }) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState(row.history.length);
  const versions = [
    { id: "original", who: t("verify:dataset"), at: null, entities: row.original, answer: null },
    ...row.history.map((v) => ({ ...v, entities: v.answer.entities }))
  ];
  const current = versions[picked] ?? versions.at(-1)!;
  // Compared with the same person's previous answer, or with the dataset if it is their first.
  const before = versions.slice(0, picked).findLast((v, i) => i === 0 || v.who === current.who);
  return (
    <section>
      <h2 style={{ fontSize: "18px", marginBottom: "10px" }}>{t("verify:versions")}</h2>
      <div role="group" aria-label={t("verify:versions")} className="sorot-folders">
        {versions.map((v, i) => (
          <button key={v.id} type="button" aria-pressed={i === picked} onClick={() => setPicked(i)}>
            <strong>{i === 0 ? t("verify:original") : t("verify:version", { number: i })}</strong>
            <span>{v.who}</span>
          </button>
        ))}
      </div>
      <Card className="sorot-folder-page">
        <p style={{ fontSize: "18px", lineHeight: 1.8, overflowWrap: "anywhere" }}>
          <MarkedText text={row.text} entities={current.entities} colors={colors} />
        </p>
        {current.at && <p className="sorot-muted">{formatTime(current.at)}</p>}
        {current.answer && before && (
          <div style={{ marginTop: "8px" }}>
            {entitiesKey(before.entities) === entitiesKey(current.entities) ? (
              <p>{t("verify:versionSame")}</p>
            ) : (
              <Diff original={before.entities} answer={current.answer} />
            )}
            {current.answer.comment && <p style={{ marginTop: "6px" }}>“{current.answer.comment}”</p>}
          </div>
        )}
      </Card>
    </section>
  );
}

function InkRow({ id }: { id: string }) {
  const { t } = useTranslation();
  const locale = useAppStore((s) => s.locale);
  const colors = useLabelColors();
  const { data, failed } = useLoaded<RowDetail>(`/items/${id}`);
  if (!data) return <Card>{t(failed ? "verify:loadFailed" : "verify:loading")}</Card>;
  if (data.blind) return <Card>{t("verify:blindRow")}</Card>;
  const pairs = data.answers.flatMap((a, i) => data.answers.slice(i + 1).map((b) => ({ a, b, f1: matchF1(a.answer, b.answer) })));
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
      <div className="sorot-verify-grid">
        <Card>
          <p style={{ fontSize: "21px", lineHeight: 1.9, overflowWrap: "anywhere" }}>
            <InkText text={data.text} answers={data.answers} colors={colors} />
          </p>
          <ul className="sorot-map-legend" style={{ marginBottom: "12px" }}>
            {(["all", "some", "label"] as const).map((k) => (
              <li key={k}>
                <span className="sorot-ink sorot-ink-key" data-kind={k} />
                {t(`verify:ink.${k}`)}
              </li>
            ))}
          </ul>
          {data.answers.map((a) => (
            <div key={a.id} className="sorot-ink-person">
              <strong>{a.who}</strong>
              <span>
                <MarkedText text={data.text} entities={a.answer.entities} colors={colors} />
              </span>
            </div>
          ))}
          {data.decision?.answer && (
            <div className="sorot-ink-person">
              <strong>{t("verify:finalResult")}</strong>
              <span>
                <MarkedText text={data.text} entities={data.decision.answer.entities} colors={colors} />
              </span>
            </div>
          )}
        </Card>
        <Card>
          <h2 style={{ fontSize: "16px", marginBottom: "8px" }}>{t("verify:inkMatch")}</h2>
          {pairs.map(({ a, b, f1 }) => (
            <div key={`${a.id}${b.id}`} className="sorot-bar-row">
              <span>{t("verify:mapPairOf", { a: a.who, b: b.who })}</span>
              <span className="sorot-track" aria-hidden="true">
                <span style={{ width: `${f1 * 100}%`, background: "var(--sorot-ink)" }} />
              </span>
              <strong>{formatNumber(f1, locale, { maximumFractionDigits: 2, minimumFractionDigits: 2 })}</strong>
            </div>
          ))}
          <p className="sorot-muted">{t("verify:inkMatchHint")}</p>
        </Card>
      </div>
      <Versions key={`${data.id}-${data.history.length}`} row={data} colors={colors} />
    </div>
  );
}

/** One shared row at a time: whose ink overlaps, and how the answer changed. */
export function VerifyInk({ startId }: { startId: string | null }) {
  const { t } = useTranslation();
  const { data, failed, reload } = useLoaded<DisagreementMap>("/map");
  const [picked, setPicked] = useState(startId);
  if (!data) {
    return (
      <Card>
        <p>{t(failed ? "verify:loadFailed" : "verify:loading")}</p>
        {failed && <Button onClick={() => void reload()}>{t("verify:retry")}</Button>}
      </Card>
    );
  }
  const rows = data.rows
    .map((r, i) => ({ id: r.id, number: i + 1, differs: r.pairs.some((p) => p.kind !== "agree") }))
    .sort((a, b) => Number(b.differs) - Number(a.differs));
  const index = Math.max(0, rows.findIndex((r) => r.id === picked));
  const current = rows[index];
  if (!current) {
    return (
      <Card>
        <h2 style={{ fontSize: "18px", marginBottom: "6px" }}>{t("verify:mapEmpty")}</h2>
        <p>{t("verify:inkEmpty")}</p>
      </Card>
    );
  }
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        <h1 style={{ fontSize: "24px" }}>{t("verify:mapRow", { number: current.number })}</h1>
        <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
          <Button disabled={index === 0} onClick={() => setPicked(rows[index - 1]!.id)}>
            {t("work:prev")}
          </Button>
          <select className="sorot-input" style={{ width: "auto" }} aria-label={t("verify:inkPick")} value={current.id} onChange={(e) => setPicked(e.target.value)}>
            {rows.map((r) => (
              <option key={r.id} value={r.id}>
                {t(r.differs ? "verify:inkDiffers" : "verify:inkSame", { number: r.number })}
              </option>
            ))}
          </select>
          <Button disabled={index === rows.length - 1} onClick={() => setPicked(rows[index + 1]!.id)}>
            {t("work:next")}
          </Button>
        </div>
      </div>
      <InkRow key={current.id} id={current.id} />
    </div>
  );
}
