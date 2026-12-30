import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { entitiesKey, needsPiiComment, type PiiAnswer, type SampleField } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { Button, Card } from "../../ui/primitives";
import { RowNav, useLastSeen } from "../../ui/RowNav";
import { VerifyError, errorKey, itemEntities, itemText, verifyCall, type Task, type ThreadView } from "./api";
import { RowThreads } from "./Discussion";
import { RowTags, TagInput, hasMissingTags, reviewerFields } from "./Tags";
import type { TextRange } from "./spans";
import { useLoaded } from "./useLoaded";
import { PiiEditor, PiiQuestions } from "./PiiEditor";
import { useSavedAnswer } from "./useSavedAnswer";

type Flush = ReturnType<typeof useSavedAnswer>["flush"];

interface RowRef {
  id: string;
  done: boolean;
  /** My last answer said everything was right. */
  clean: boolean;
  /** Part of the newest batch. */
  latest: boolean;
}

/** Rows fetched at once around the open one, so moving on is instant. */
const AHEAD = 15;
const BEHIND = 4;

export function VerifyWorkbench() {
  const { t } = useTranslation();
  const guidelines = useAppStore((s) => s.guidelines);
  const projectId = useAppStore((s) => s.activeProjectId);
  const actorId = useAppStore((s) => s.actorId);
  const [rows, setRows] = useState<RowRef[] | null>(null);
  const [tasks, setTasks] = useState<Record<string, Task>>({});
  const [fields, setFields] = useState<SampleField[]>([]);
  /** Equal to rows.length once every row is finished. */
  const [index, setIndex] = useState(0);
  const [noneLeft, setNoneLeft] = useState(false);
  const [failed, setFailed] = useState(false);
  const [moving, setMoving] = useState(false);
  const flush = useRef<Flush | null>(null);

  const load = useCallback(async (claim = false, keepId?: string) => {
    setFailed(false);
    setRows(null);
    setTasks({});
    try {
      if (claim) await verifyCall("/next", { claim: true });
      const res = await verifyCall<{ rows: RowRef[] }>("/rows");
      const kept = keepId ? res.rows.findIndex((r) => r.id === keepId) : -1;
      const open = kept >= 0 ? kept : res.rows.findIndex((r) => !r.done);
      setRows(res.rows);
      setIndex(open < 0 ? res.rows.length : open);
      setNoneLeft(claim && open < 0);
    } catch {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const ids = useMemo(() => (rows ?? []).map((r) => r.id), [rows]);
  const lastSeen = useLastSeen(`${projectId}:${actorId}`, ids, index);
  const currentId = ids[index];
  const current = currentId ? tasks[currentId] : undefined;

  useEffect(() => {
    if (!currentId || current || failed) return;
    let live = true;
    const wanted = ids.slice(Math.max(0, index - BEHIND), index + AHEAD).filter((id) => !tasks[id]);
    verifyCall<{ tasks: Task[]; fields: SampleField[] }>(`/tasks?ids=${wanted.join(",")}`).then(
      (res) => {
        if (!live) return;
        setFields(res.fields);
        if (!res.tasks.some((x) => x.item.id === currentId)) setFailed(true);
        setTasks((known) => ({ ...known, ...Object.fromEntries(res.tasks.map((x) => [x.item.id, x])) }));
      },
      () => live && setFailed(true)
    );
    return () => {
      live = false;
    };
  }, [currentId, current, failed, ids, index, tasks]);

  // A row that was open may have a newer answer now, so it is fetched again when reopened.
  const open = (next: number) => {
    setTasks((known) => Object.fromEntries(Object.entries(known).filter(([id]) => id !== currentId)));
    setIndex(next);
  };
  const go = async (next: number) => {
    setMoving(true);
    try {
      await flush.current?.();
      open(next);
    } catch {
      // The save message on the row already says what happened; stay so nothing is lost.
    } finally {
      setMoving(false);
    }
  };

  const done = () => {
    const updated = rows!.map((r, i) => (i === index ? { ...r, done: true } : r));
    // While correcting earlier answers, go through them in order; otherwise go to the next row still open.
    const correcting = rows![index]!.done && index + 1 < updated.length;
    const later = updated.findIndex((r, i) => i > index && !r.done);
    const target = correcting ? index + 1 : later >= 0 ? later : updated.findIndex((r) => !r.done);
    // Asking again shows any row that was sent back meanwhile.
    if (target < 0) return void load();
    setRows(updated);
    open(target);
  };

  const top = useRef<HTMLDivElement>(null);
  // On a phone the submit button is below the sentence, so the next one would open out of sight.
  useEffect(() => {
    if (top.current && top.current.getBoundingClientRect().top < 0) top.current.scrollIntoView({ block: "start" });
  }, [currentId]);

  const batch = (rows ?? []).filter((r) => r.latest);
  const checked = batch.filter((r) => r.done).length;
  const started = (rows?.length ?? 0) > 0;
  return (
    <div ref={top} style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
        <div>
          <h1 style={{ fontSize: "24px" }}>{t("verify:title")}</h1>
          {started && (
            <>
              <p style={{ fontSize: "14px" }}>
                {currentId && `${t("work:progress", { index: index + 1, total: ids.length })} · `}
                {t("verify:batchProgress", { done: checked, total: batch.length })}
              </p>
              <progress className="sorot-progress" max={batch.length} value={checked} aria-label={t("verify:progressTitle")} />
            </>
          )}
        </div>
        {started && <RowNav index={index} total={ids.length} lastSeen={lastSeen} disabled={moving} onGo={(i) => void go(i)} />}
      </div>
      {failed ? (
        <Card role="alert">
          <p style={{ marginBottom: "8px" }}>{t("verify:loadFailed")}</p>
          <Button onClick={() => void load()}>{t("verify:retry")}</Button>
        </Card>
      ) : !rows || (currentId && !current) ? (
        <Card>{t("verify:loading")}</Card>
      ) : !current ? (
        <Card>
          {noneLeft ? (
            <p>{t("verify:empty")}</p>
          ) : (
            <>
              <h2 style={{ fontSize: "20px", marginBottom: "6px" }}>{t(started ? "verify:batchDone" : "verify:batchFirst")}</h2>
              {started && (
                <div className="sorot-tiles" style={{ margin: "12px 0" }}>
                  <div className="sorot-tile">
                    <strong>{batch.filter((r) => r.clean).length}</strong>
                    <span>{t("verify:batchClean")}</span>
                  </div>
                  <div className="sorot-tile">
                    <strong>{batch.filter((r) => !r.clean).length}</strong>
                    <span>{t("verify:batchFlagged")}</span>
                  </div>
                  <div className="sorot-tile">
                    <strong>{ids.length}</strong>
                    <span>{t("verify:batchTotal")}</span>
                  </div>
                </div>
              )}
              <p style={{ marginBottom: "14px" }}>{t(started ? "verify:batchDoneBody" : "verify:batchFirstBody")}</p>
              <Button variant="primary" onClick={() => void load(true)}>
                {t(started ? "verify:batchNext" : "verify:batchStart")}
              </Button>{" "}
              {started && <Button onClick={() => useAppStore.getState().setRoute("home")}>{t("verify:seeProgress")}</Button>}
            </>
          )}
        </Card>
      ) : (
        <TaskView
          key={`${current.item.id}-${current.parentId}`}
          task={current}
          fields={fields}
          flushRef={flush}
          onDone={done}
          onReload={() => void load(false, currentId)}
        />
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

function TaskView({
  task,
  fields,
  flushRef,
  onDone,
  onReload
}: {
  task: Task;
  fields: SampleField[];
  flushRef: React.RefObject<Flush | null>;
  onDone: () => void;
  onReload: () => void;
}) {
  const { t } = useTranslation();
  const { answer, change, submit, flush, state } = useSavedAnswer(task);
  const [error, setError] = useState<string | null>(null);
  const [range, setRange] = useState<TextRange | null>(null);
  const [unsent, setUnsent] = useState(false);
  const talk = useLoaded<{ blind: boolean; threads: ThreadView[] }>(`/items/${task.item.id}/threads`);
  const notes = (talk.data?.threads ?? []).flatMap((th, i) => (th.segment ? [{ ...th.segment, n: i + 1 }] : []));
  useEffect(() => {
    // Leaving the row would lose a comment that was typed but not sent.
    flushRef.current = async () => {
      if (unsent) {
        setError(t("discuss:unsent"));
        throw new Error("unsent_comment");
      }
      return flush();
    };
    return () => {
      flushRef.current = null;
    };
  }, [flushRef, flush, unsent, t]);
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
    if (unsent) {
      setError(t("discuss:unsent"));
      return;
    }
    if (final.maskOk === null || final.sentenceOk === null) {
      setError(t("verify:errors.incomplete_answer"));
      return;
    }
    if (needsPiiComment(itemEntities(task.item), final)) {
      setError(t("verify:errors.comment_required"));
      return;
    }
    if (hasMissingTags(fields, final.tags)) {
      setError(t("verify:errors.tags_required"));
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
        <div style={{ display: "flex", flexDirection: "column", gap: "14px", minWidth: 0 }}>
          <PiiEditor
            item={task.item}
            value={answer}
            onChange={edit}
            notes={notes}
            onComment={(next) => {
              setRange(next);
              requestAnimationFrame(() => document.getElementById("row-comment")?.focus());
            }}
          />
          <RowThreads
            itemId={task.item.id}
            text={itemText(task.item)}
            list={talk.data}
            range={range}
            onRange={setRange}
            onUnsent={setUnsent}
            onChanged={() => void talk.reload()}
          />
        </div>
        <Card>
          <RowTags fields={fields} tags={task.tags} />
          {reviewerFields(fields).map((f) => (
            <div key={f.id} style={{ marginBottom: "14px" }}>
              <TagInput field={f} value={answer.tags?.[f.id]} onChange={(v) => edit({ ...answer, tags: { ...answer.tags, [f.id]: v } })} />
            </div>
          ))}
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
