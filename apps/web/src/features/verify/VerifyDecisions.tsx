import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { createId, type PiiAnswer } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Tabs } from "../../ui/Tabs";
import { Button, Card } from "../../ui/primitives";
import { VerifyError, errorKey, itemEntities, verifyCall, type DecisionTask, type Summary } from "./api";
import { Diff } from "./RowPanel";
import { VerifyFeed } from "./VerifyFeed";
import { useLoaded } from "./useLoaded";
import { PiiEditor, PiiQuestions } from "./PiiEditor";
import { VerifyMap } from "./VerifyMap";

export type ReviewTab = "feed" | "queue" | "map";
let startTab: ReviewTab = "feed";
/** Choose which section Review opens with next time. */
export function openReviewAt(tab: ReviewTab) {
  startTab = tab;
}

export function VerifyReview() {
  const { t } = useTranslation();
  const role = useAppStore((s) => s.role);
  const [tab, setTab] = useState<ReviewTab>(startTab);
  const { data } = useLoaded<Summary>("/summary", 20_000);
  if (role !== "admin" && role !== "organizer") return <VerifyDecisions />;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <Tabs
        label={t("nav:review")}
        value={tab}
        onChange={(next) => {
          openReviewAt(next);
          setTab(next);
        }}
        tabs={[
          { key: "feed", name: t("verify:feedTitle") },
          { key: "queue", name: t("verify:decisionsTitle"), count: data?.decision ?? 0 },
          { key: "map", name: t("verify:mapTab") }
        ]}
      />
      {tab === "feed" ? <VerifyFeed /> : tab === "queue" ? <VerifyDecisions /> : <VerifyMap />}
    </div>
  );
}

function VerifyDecisions() {
  const { t } = useTranslation();
  const [tasks, setTasks] = useState<DecisionTask[] | null>(null);
  const [next, setNext] = useState<number | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async (after: number | null) => {
    setFailed(false);
    try {
      const res = await verifyCall<{ tasks: DecisionTask[]; next: number | null }>(
        `/decisions${after === null ? "" : `?after=${after}`}`
      );
      setTasks((prev) => (after === null ? res.tasks : [...(prev ?? []), ...res.tasks]));
      setNext(res.next);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load(null);
  }, [load]);

  const current = tasks?.find((x) => x.item.id === picked) ?? tasks?.[0];
  const done = (itemId: string) => {
    const rest = (tasks ?? []).filter((x) => x.item.id !== itemId);
    setTasks(rest);
    if (rest.length === 0) void load(null);
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h1 style={{ fontSize: "24px" }}>{t("verify:decisionsTitle")}</h1>
      {failed && (
        <Card role="alert">
          <p style={{ marginBottom: "8px" }}>{t("verify:loadFailed")}</p>
          <Button onClick={() => void load(null)}>{t("verify:retry")}</Button>
        </Card>
      )}
      {!tasks && !failed && <Card>{t("verify:loading")}</Card>}
      {tasks && !current && (
        <Card>
          <p style={{ fontWeight: 600 }}>{t("verify:decisionsEmpty")}</p>
          <p>{t("verify:decisionsWhy")}</p>
        </Card>
      )}
      {current && (
        <>
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {tasks!.map((x) => (
              <Button
                key={x.item.id}
                variant={x === current ? "primary" : "default"}
                aria-pressed={x === current}
                onClick={() => setPicked(x.item.id)}
              >
                {(x.item.externalId ?? x.item.id).slice(-6)}
              </Button>
            ))}
            {next !== null && <Button onClick={() => void load(next)}>{t("verify:decisionsMore")}</Button>}
          </div>
          <DecisionView key={current.item.id} task={current} onDone={() => done(current.item.id)} onReload={() => void load(null)} />
        </>
      )}
    </div>
  );
}

function DecisionView({ task, onDone, onReload }: { task: DecisionTask; onDone: () => void; onReload: () => void }) {
  const { t } = useTranslation();
  const [value, setValue] = useState<PiiAnswer>({ ...task.answers[0]!.answer, comment: "" });
  const [from, setFrom] = useState(task.answers[0]!.id);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);

  const choose = (id: string, answer: PiiAnswer) => {
    setFrom(id);
    setValue({ ...answer, comment: value.comment });
  };

  const edit = (next: PiiAnswer) => {
    if (!stale) setError(null);
    setValue(next);
  };

  const decide = async (action: "approve" | "request_revision") => {
    setBusy(true);
    setError(null);
    try {
      await verifyCall(`/items/${task.item.id}/decision`, {
        ...value,
        id: createId(),
        action,
        reason: value.comment,
        comment: "",
        basedOn: task.answers.map((a) => a.id)
      });
      onDone();
    } catch (err) {
      setError(t(errorKey(err)));
      setStale(err instanceof VerifyError && err.code !== "comment_required" && err.code !== "incomplete_answer");
      setBusy(false);
    }
  };

  const original: PiiAnswer = { entities: itemEntities(task.item), maskOk: true, sentenceOk: true, sentenceFix: "", comment: "" };
  return (
    <div className="sorot-verify-grid">
      <PiiEditor key={from} item={task.item} value={value} onChange={edit} />
      <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
        <Card>
          <h2 style={{ fontSize: "16px", marginBottom: "8px" }}>{t("verify:startFrom")}</h2>
          <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
            {task.answers.map((a) => (
              <button key={a.id} type="button" className="sorot-pii-choice" aria-pressed={from === a.id} onClick={() => choose(a.id, a.answer)}>
                <strong>{a.name}</strong>
                <span>
                  {t("verify:maskQuestion")} {t(a.answer.maskOk ? "verify:yes" : "verify:no")}
                </span>
                <span>
                  {t("verify:sentenceQuestion")} {t(a.answer.sentenceOk ? "verify:yes" : "verify:no")}
                </span>
                {a.answer.sentenceFix && <span>{t("verify:proposed", { text: a.answer.sentenceFix })}</span>}
                {a.answer.comment && <span>“{a.answer.comment}”</span>}
                <Diff original={original.entities} answer={a.answer} />
              </button>
            ))}
            <button type="button" className="sorot-pii-choice" aria-pressed={from === "original"} onClick={() => choose("original", original)}>
              <strong>{t("verify:original")}</strong>
            </button>
          </div>
        </Card>
        <Card>
          <PiiQuestions item={task.item} value={value} onChange={edit} />
          {error && (
            <div role="alert" style={{ marginTop: "12px", fontWeight: 600 }}>
              <p>{error}</p>
              {stale && <Button onClick={onReload}>{t("verify:retry")}</Button>}
            </div>
          )}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "14px" }}>
            <Button variant="ink" disabled={busy} onClick={() => void decide("approve")}>
              {t("verify:approve")}
            </Button>
            <Button disabled={busy} onClick={() => void decide("request_revision")}>
              {t("verify:sendBack")}
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}

/** Marks this reviewer added (+) or dropped (−) compared with the dataset. */
