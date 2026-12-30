import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { entitiesKey, needsPiiComment, type PiiAnswer } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";
import { VerifyError, errorKey, itemEntities, verifyCall, type Task } from "./api";
import { PiiEditor, PiiQuestions } from "./PiiEditor";
import { useSavedAnswer } from "./useSavedAnswer";

const REFILL_BELOW = 3;

export function VerifyWorkbench() {
  const { t } = useTranslation();
  const guidelines = useAppStore((s) => s.guidelines);
  const [mode, setMode] = useState<"queue" | "mine">("queue");
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async (from: "queue" | "mine", keep: Task[] = []) => {
    setFailed(false);
    try {
      const res = await (from === "queue"
        ? verifyCall<{ tasks: Task[] }>("/next", {})
        : verifyCall<{ tasks: Task[] }>("/mine"));
      const have = new Set(keep.map((k) => k.item.id));
      setTasks([...keep, ...res.tasks.filter((x) => !have.has(x.item.id))]);
    } catch {
      if (keep.length === 0) setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load("queue");
  }, [load]);

  const switchTo = (next: "queue" | "mine") => {
    setMode(next);
    setTasks(null);
    void load(next);
  };

  const done = () => {
    const rest = (tasks ?? []).slice(1);
    if (rest.length === 0) setTasks(null);
    else setTasks(rest);
    if (mode === "queue" && rest.length < REFILL_BELOW) void load("queue", rest);
    if (mode === "mine" && rest.length === 0) switchTo("queue");
  };

  const current = tasks?.[0];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ fontSize: "24px" }}>{t(mode === "queue" ? "verify:title" : "verify:previous")}</h1>
          {tasks && <p style={{ fontSize: "14px" }}>{t("verify:held", { count: tasks.length })}</p>}
        </div>
        <Button onClick={() => switchTo(mode === "queue" ? "mine" : "queue")}>
          {t(mode === "queue" ? "verify:previous" : "verify:backToQueue")}
        </Button>
      </div>
      {failed ? (
        <Card role="alert">
          <p style={{ marginBottom: "8px" }}>{t("verify:loadFailed")}</p>
          <Button onClick={() => void load(mode)}>{t("verify:retry")}</Button>
        </Card>
      ) : !tasks ? (
        <Card>{t("verify:loading")}</Card>
      ) : !current ? (
        <Card>{t(mode === "queue" ? "verify:empty" : "verify:previousEmpty")}</Card>
      ) : (
        <TaskView key={`${mode}-${current.item.id}-${current.parentId}`} task={current} onDone={done} onReload={() => switchTo(mode)} />
      )}
      <Card>
        <details>
          <summary style={{ fontWeight: 700, cursor: "pointer" }}>{t("verify:guideline")}</summary>
          <p style={{ whiteSpace: "pre-wrap", fontSize: "14px", marginTop: "8px" }}>
            {guidelines[guidelines.length - 1]?.markdown ?? ""}
          </p>
        </details>
      </Card>
    </div>
  );
}

function TaskView({ task, onDone, onReload }: { task: Task; onDone: () => void; onReload: () => void }) {
  const { t } = useTranslation();
  const { answer, change, submit, state } = useSavedAnswer(task);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [busy, setBusy] = useState(false);
  // "All correct" must never wipe out a complaint the reviewer already recorded.
  const untouched =
    entitiesKey(itemEntities(task.item)) === entitiesKey(answer.entities) &&
    answer.maskOk !== false &&
    answer.sentenceOk !== false &&
    !answer.comment.trim();
  const edit = (next: PiiAnswer) => {
    setError(null);
    change(next);
  };

  const handleSubmit = async (final: PiiAnswer) => {
    if (busy) return;
    if (final.maskOk === null || final.sentenceOk === null) {
      setError(t("verify:errors.incomplete_answer"));
      return;
    }
    if (needsPiiComment(itemEntities(task.item), final)) {
      setError(t("verify:errors.comment_required"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await submit(final);
      onDone();
    } catch (err) {
      setError(t(errorKey(err)));
      setStale(err instanceof VerifyError);
      setBusy(false);
    }
  };
  const allGood = () => void handleSubmit({ ...answer, maskOk: true, sentenceOk: true, sentenceFix: "" });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void handleSubmit(answer);
        return;
      }
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (typing || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key.toLowerCase() === "y" && untouched) allGood();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const status = { idle: null, dirty: "saveDirty", saving: "saveSaving", saved: "saveSaved", error: "saveError" }[state];
  return (
    <>
      {task.returnedReason && (
        <Card style={{ background: "var(--sorot-unsure)" }}>{t("verify:returned", { reason: task.returnedReason })}</Card>
      )}
      <div className="sorot-verify-grid">
        <PiiEditor item={task.item} value={answer} onChange={edit} />
        <Card>
          <PiiQuestions item={task.item} value={answer} onChange={edit} />
          {error && (
            <div role="alert" style={{ marginTop: "12px", fontWeight: 600 }}>
              <p>{error}</p>
              {stale && <Button onClick={onReload}>{t("verify:retry")}</Button>}
            </div>
          )}
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "14px" }}>
            {untouched && (
              <Button variant="primary" disabled={busy} onClick={allGood}>
                {t("verify:allGood")}
              </Button>
            )}
            <Button variant={untouched ? "default" : "primary"} disabled={busy} onClick={() => void handleSubmit(answer)}>
              {t("verify:submit")}
            </Button>
          </div>
          <p style={{ fontSize: "13px", marginTop: "10px" }}>{t("verify:shortcuts")}</p>
          <p aria-live="polite" data-testid="save-state" style={{ fontSize: "13px", fontWeight: 600, minHeight: "20px" }}>
            {status && t(`verify:${status}`)}
          </p>
        </Card>
      </div>
    </>
  );
}
