import { createId } from "./ids.js";
import type { AnnotationRevision, RevisionFlag, RevisionKind } from "./domain.js";
import type { AnswerPayload } from "./payloads.js";

export interface AnnotationCommand {
  readonly type: string;
  apply(state: readonly AnswerPayload[]): AnswerPayload[];
  invert(state: readonly AnswerPayload[]): AnswerPayload[];
}

export function addPayloadCommand(payload: AnswerPayload): AnnotationCommand {
  let insertedIndex = -1;
  return {
    type: "add_payload",
    apply(state) {
      insertedIndex = state.length;
      return [...state, payload];
    },
    invert(state) {
      if (insertedIndex < 0 || insertedIndex >= state.length) {
        return [...state];
      }
      return [...state.slice(0, insertedIndex), ...state.slice(insertedIndex + 1)];
    }
  };
}

export function replacePayloadCommand(
  index: number,
  next: AnswerPayload
): AnnotationCommand {
  let previous: AnswerPayload | undefined;
  return {
    type: "replace_payload",
    apply(state) {
      if (index < 0 || index >= state.length) {
        return [...state];
      }
      previous = state[index];
      const copy = [...state];
      copy[index] = next;
      return copy;
    },
    invert(state) {
      if (previous === undefined || index < 0 || index >= state.length) {
        return [...state];
      }
      const copy = [...state];
      copy[index] = previous;
      return copy;
    }
  };
}

/**
 * Removes a span and any relations referencing it; invert restores both span and relations
 * at their original positions.
 */
export function removeSpanCommand(spanId: string): AnnotationCommand {
  let removedEntries: Array<{ index: number; item: AnswerPayload }> = [];

  return {
    type: "remove_span",
    apply(state) {
      removedEntries = [];
      const next: AnswerPayload[] = [];
      for (let i = 0; i < state.length; i += 1) {
        const item = state[i];
        if (!item) continue;
        const isTargetSpan = item.type === "span" && item.id === spanId;
        const isAttachedRelation =
          item.type === "relation" && (item.from === spanId || item.to === spanId);
        if (isTargetSpan || isAttachedRelation) {
          removedEntries.push({ index: i, item });
        } else {
          next.push(item);
        }
      }
      return next;
    },
    invert(state) {
      const restored = [...state];
      const sorted = [...removedEntries].sort((a, b) => a.index - b.index);
      for (const entry of sorted) {
        restored.splice(entry.index, 0, entry.item);
      }
      return restored;
    }
  };
}

export interface CreateAppendRevisionInput {
  projectId: string;
  itemId: string;
  actorId: string;
  parentId: string | null;
  kind: RevisionKind;
  labelSetVersion: number;
  guidelineVersion: number;
  seconds: number;
  payload: AnswerPayload[];
  flags: RevisionFlag[];
  skipReason?: string | null;
  now?: string;
}

export function createAppendRevision(input: CreateAppendRevisionInput): AnnotationRevision {
  const now = input.now ?? new Date().toISOString();
  const base: AnnotationRevision = {
    id: createId(),
    projectId: input.projectId,
    itemId: input.itemId,
    actorId: input.actorId,
    parentId: input.parentId,
    kind: input.kind,
    labelSetVersion: input.labelSetVersion,
    guidelineVersion: input.guidelineVersion,
    seconds: input.seconds,
    payload: input.payload,
    flags: input.flags,
    submittedAt: input.kind === "draft" || input.kind === "undo" ? null : now,
    createdAt: now
  };
  if (input.skipReason !== undefined) {
    base.skipReason = input.skipReason;
  }
  return base;
}
