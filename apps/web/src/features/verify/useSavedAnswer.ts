import { useCallback, useEffect, useRef, useState } from "react";
import { createId, type PiiAnswer } from "@sorot/core";
import { VerifyError, itemEntities, verifyCall, type Task } from "./api";

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";

const AUTOSAVE_MS = 1500;
const RETRY_MS = 5000;

interface Request {
  id: string;
  kind: "draft" | "submit";
  answer: PiiAnswer;
}

/**
 * Holds one row's answer and saves it as an append-only chain of revisions.
 * Requests run one at a time, and a request that failed in transit is repeated with the same id,
 * so a lost response can neither fork the chain nor store the answer twice.
 */
export function useSavedAnswer(task: Task) {
  const [answer, setAnswer] = useState<PiiAnswer>(
    task.saved?.answer ?? { entities: itemEntities(task.item), maskOk: null, sentenceOk: null, sentenceFix: "", comment: "" }
  );
  const [state, setState] = useState<SaveState>(task.saved && !task.saved.submitted ? "saved" : "idle");
  const parent = useRef(task.parentId);
  const unsent = useRef<Request | null>(null);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef(answer);
  const version = useRef(0);
  /** The newest version already handed to a save. */
  const sent = useRef(0);
  const submitted = useRef(false);
  const [startedAt] = useState(() => Date.now());

  const send = useCallback(
    (kind: Request["kind"], next: PiiAnswer) => {
      const post = async (req: Request) => {
        unsent.current = req;
        try {
          await verifyCall(`/items/${task.item.id}/revisions`, {
            ...req.answer,
            id: req.id,
            kind: req.kind,
            parentId: parent.current,
            seconds: Math.round((Date.now() - startedAt) / 1000)
          }, task.item.projectId);
        } catch (err) {
          if (err instanceof VerifyError) unsent.current = null; // Refused, so not stored.
          throw err;
        }
        parent.current = req.id;
        unsent.current = null;
      };
      const run = async () => {
        const sentVersion = version.current;
        sent.current = sentVersion;
        setState("saving");
        try {
          if (unsent.current) await post(unsent.current);
          await post({ id: createId(), kind, answer: next });
          if (kind === "submit") submitted.current = true;
          setState(version.current === sentVersion ? "saved" : "dirty");
        } catch (err) {
          sent.current = -1;
          setState("error");
          throw err;
        }
      };
      const result = chain.current.then(run, run);
      chain.current = result.catch(() => undefined);
      return result;
    },
    [task.item.id, task.item.projectId, startedAt]
  );

  // Going to another screen must not lose what was changed in the last moment before autosave.
  useEffect(
    () => () => {
      if (!submitted.current && version.current > 0 && sent.current !== version.current) void send("draft", latest.current).catch(() => undefined);
    },
    [send]
  );

  const change = useCallback((next: PiiAnswer) => {
    latest.current = next;
    version.current += 1;
    setAnswer(next);
    setState("dirty");
  }, []);

  useEffect(() => {
    if (state !== "dirty" && state !== "error") return;
    const timer = setTimeout(
      () => void send("draft", latest.current).catch(() => undefined),
      state === "error" ? RETRY_MS : AUTOSAVE_MS
    );
    return () => clearTimeout(timer);
  }, [state, answer, send]);

  useEffect(() => {
    if (state === "idle" || state === "saved") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state]);

  const submit = useCallback((final: PiiAnswer) => send("submit", final), [send]);
  /** Stores anything not saved yet; call before leaving the row. */
  const flush = useCallback(
    () => (state === "dirty" || state === "error" ? send("draft", latest.current) : chain.current),
    [state, send]
  );
  return { answer, change, submit, flush, state };
}
