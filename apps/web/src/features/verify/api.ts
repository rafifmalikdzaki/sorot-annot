import type { CommentKind, Item, PiiAnswer, PiiDifference, PiiDisagreement, PiiEntity, SampleField, TagValues } from "@sorot/core";
import { useAppStore } from "../../app/store";

export type RowState = "open" | "decision" | "verified";

export interface Task {
  item: Item;
  parentId: string | null;
  saved: { answer: PiiAnswer; submitted: boolean } | null;
  returnedReason: string | null;
  /** From the dataset or an organizer. */
  tags: TagValues;
}

export interface ThreadView {
  id: string;
  itemId: string;
  segment: { start: number; end: number } | null;
  done: boolean;
  /** Organizers only: picked for the next guideline, or already in it. */
  rule: "draft" | "published" | null;
  canFinish: boolean;
  comments: Array<{ id: string; kind: CommentKind; body: string; at: string; mine: boolean; who: string | null; by: "organizer" | "reviewer"; number: number }>;
}

export interface ThreadList {
  open: number;
  threads: Array<ThreadView & { text: string }>;
}

export interface DecisionTask {
  item: Item;
  answers: Array<{ id: string; name: string; answer: PiiAnswer }>;
}

export interface Summary {
  minReviewers: number;
  total: number;
  open: number;
  decision: number;
  verified: number;
  test: { total: number; verified: number };
  mine: number;
  /** For organizers and admins only. */
  team: {
    people: Array<{ id: string; name: string; done: number; clean: number; waiting: number; last: string | null }>;
    hours: Array<{ hour: string; n: number }>;
  } | null;
}

/** One reviewer's own work. */
export interface MyWork {
  waiting: number;
  outcomes: { clean?: number; changed?: number; flagged?: number };
  hours: Array<{ hour: string; n: number }>;
  finds: { missed: number; label: number; visible: number; boundary: number; sentence: number };
  /** Final decisions on rows I checked: the same marks as mine, or other ones. */
  decisions: { same: number; other: number; learn: Array<{ text: string; differences: PiiDifference[] }> };
}

export interface Votes {
  yes: number;
  no: number;
  split: number;
}

export interface Agreement {
  pairs: number;
  enough: boolean;
  minPairs: number;
  exactSpans: number | null;
  spanF1: number | null;
  mask: Votes;
  sentence: Votes;
  /** How often one person used label a where the other used b; "-" means not marked. */
  labels: Array<{ a: string; b: string; n: number }>;
}

export interface MapPair {
  a: number;
  b: number;
  kind: PiiDisagreement;
  differences: PiiDifference[];
}

export interface DisagreementMap {
  people: string[];
  rows: Array<{ id: string; guideline: number; pairs: MapPair[] }>;
}

interface Excerpt {
  text: string;
  cut: boolean;
  entities: PiiEntity[];
}

export interface RowPage {
  total: number;
  pages: number;
  splits: Array<{ name: string; count: number }>;
  items: Array<Excerpt & { id: string; number: number; externalId: string | null; split: string; state: RowState; checks: number; labels: string[] }>;
}

export interface LabelCounts {
  labels: Array<{ label: string; n: number }>;
}

export interface FeedEvent extends Excerpt {
  id: string;
  itemId: string;
  who: string;
  at: string;
  kind: "check" | "decision";
  what: string;
  comment: string;
}

export interface Feed {
  events: FeedEvent[];
  next: string | null;
}

export interface RowDetail {
  id: string;
  externalId: string | null;
  split: string;
  text: string;
  original: PiiEntity[];
  state: RowState;
  /** This row is mine to check and I have not answered yet, so others' answers are hidden. */
  blind: boolean;
  fields: SampleField[];
  tags: TagValues;
  answers: Array<{ id: string; who: string; at: string; answer: PiiAnswer }>;
  /** Every version in order, decisions included. */
  history: Array<{ id: string; who: string; at: string; answer: PiiAnswer }>;
  decision: { who: string; at: string; action: string; reason: string; answer: PiiAnswer | null } | null;
}

export const STATE_COLOR: Record<RowState, string> = {
  verified: "var(--sorot-label-1)",
  decision: "var(--sorot-unsure)",
  open: "var(--sorot-paper)"
};

/** The server answered and refused; retrying the same request will not help. */
export class VerifyError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export function verifyUrl(path: string, projectId = useAppStore.getState().activeProjectId): string {
  return `${useAppStore.getState().apiBaseUrl}/api/verify/${projectId}${path}`;
}

/** Pass the project when the call may still be running after someone has left it. */
export async function verifyCall<T>(path: string, body?: unknown, projectId?: string): Promise<T> {
  const res = await fetch(verifyUrl(path, projectId), {
    credentials: "include",
    ...(body === undefined
      ? {}
      : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
  if (!res.ok) throw new VerifyError(data.error ?? "unknown");
  return data as T;
}

const KNOWN_ERRORS = new Set([
  "changed_elsewhere",
  "already_decided",
  "comment_required",
  "incomplete_answer",
  "self_review",
  "not_assigned",
  "bad_label",
  "too_many_labels",
  "tags_required",
  "bad_tag",
  "bad_options",
  "tag_name_used",
  "tag_form_fixed",
  "too_many"
]);

export function errorKey(err: unknown): string {
  return `verify:errors.${err instanceof VerifyError && KNOWN_ERRORS.has(err.code) ? err.code : "unknown"}`;
}

export function itemText(item: Item): string {
  return String(item.content.text ?? "");
}

export function itemEntities(item: Item): PiiEntity[] {
  return ((item.content.entities as PiiEntity[] | undefined) ?? []).map(({ start, end, label, text, action }) => ({
    start,
    end,
    label,
    text,
    action
  }));
}
