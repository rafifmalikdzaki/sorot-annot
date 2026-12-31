import { useCallback, useRef } from "react";
import type { PiiAnswer } from "@sorot/core";

const LIMIT = 200;

/** Undo and redo for marks and the yes/no answers. Typed text keeps the browser's own undo. */
export function useAnswerHistory(answer: PiiAnswer, change: (next: PiiAnswer) => void) {
  const past = useRef<PiiAnswer[]>([]);
  const future = useRef<PiiAnswer[]>([]);

  const edit = useCallback(
    (next: PiiAnswer) => {
      if (next.entities !== answer.entities || next.maskOk !== answer.maskOk || next.sentenceOk !== answer.sentenceOk) {
        past.current = [...past.current.slice(-LIMIT), answer];
        future.current = [];
      }
      change(next);
    },
    [answer, change]
  );

  const step = (from: typeof past, to: typeof past) => {
    const back = from.current.pop();
    if (!back) return;
    to.current.push(answer);
    change({
      ...answer,
      entities: back.entities,
      maskOk: back.maskOk,
      sentenceOk: back.sentenceOk,
      // Answering "yes" clears the proposed sentence, so undoing that brings it back.
      sentenceFix: back.sentenceOk === answer.sentenceOk ? answer.sentenceFix : back.sentenceFix
    });
  };
  return {
    edit,
    undo: () => step(past, future),
    redo: () => step(future, past),
    canUndo: past.current.length > 0,
    canRedo: future.current.length > 0
  };
}
