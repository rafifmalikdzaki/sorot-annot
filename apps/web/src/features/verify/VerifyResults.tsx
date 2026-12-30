import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatNumber } from "@sorot/i18n";
import { krippendorffAlpha } from "@sorot/metrics";
import { useAppStore } from "../../app/store";
import { Tabs } from "../../ui/Tabs";
import { Button, Card } from "../../ui/primitives";
import { verifyUrl, type Agreement, type Votes } from "./api";
import { MetricCalculator, MetricPicker } from "./VerifyMetrics";
import { VerifyStudio } from "./VerifyStudio";
import { useLoaded } from "./useLoaded";

/** Each split pair is one yes and one no; order does not matter to alpha. */
function alpha(votes: Votes) {
  const pair = (a: string, b: string, n: number) => Array.from({ length: n }, () => [a, b]);
  return krippendorffAlpha([...pair("yes", "yes", votes.yes), ...pair("no", "no", votes.no), ...pair("yes", "no", votes.split)]);
}

export function VerifyResults() {
  const { t } = useTranslation();
  const { role, locale } = useAppStore();
  const { data, failed, reload } = useLoaded<Agreement>("/agreement");
  const [tab, setTab] = useState<"agreement" | "calculator" | "picker" | "studio">("agreement");
  const canExport = role === "admin" || role === "organizer";
  const score = (n: number | null) =>
    n === null ? "—" : formatNumber(n, locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const alphaText = (votes: Votes) => {
    const a = alpha(votes);
    return a.defined ? score(a.value) : <span style={{ fontSize: "14px" }}>{t("verify:undefinedScore")}</span>;
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
      <Tabs
        label={t("results:title")}
        value={tab}
        onChange={setTab}
        tabs={[
          { key: "agreement" as const, name: t("metrics:tabAgreement") },
          { key: "calculator" as const, name: t("metrics:tabCalculator") },
          { key: "picker" as const, name: t("metrics:tabPicker") },
          ...(canExport ? [{ key: "studio" as const, name: t("studio:title") }] : [])
        ]}
      />
      {tab === "calculator" && <MetricCalculator data={data} />}
      {tab === "picker" && <MetricPicker />}
      {tab === "studio" && canExport && <VerifyStudio />}
      {tab === "agreement" && (
        <>
      <h1 style={{ fontSize: "26px" }}>{t("results:title")}</h1>
      {!data ? (
        <Card>
          <p>{t(failed ? "verify:loadFailed" : "verify:loading")}</p>
          {failed && <Button onClick={() => void reload()}>{t("verify:retry")}</Button>}
        </Card>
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
        </>
      )}
    </div>
  );
}
