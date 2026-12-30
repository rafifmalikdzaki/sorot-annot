export function rng(seed: string | number): () => number;
export function shuffle<T>(list: readonly T[], seed: string | number): T[];

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface LabeledBox extends Box {
  label: string;
}

export interface LabeledSpan {
  label: string;
  start: number;
  end: number;
}

export function iou(a: Box, b: Box): number;
export function spanF1(A: readonly LabeledSpan[], B: readonly LabeledSpan[]): number;
export function boxScore(A: readonly LabeledBox[], B: readonly LabeledBox[]): number;

export type GradableType = "choice" | "scale" | "highlight" | "box";

export interface GradeKey {
  type: GradableType | string;
  answer: unknown;
  accept?: readonly unknown[];
  need?: number;
}

export interface GradeResult {
  score: number;
  ok: boolean;
}

export function grade(key: GradeKey, given: unknown): GradeResult;

export interface TrainMark {
  id: string;
  ok: boolean;
}

export type TrainResult =
  | { state: "going"; right: number; n: number; left: number }
  | { state: "passed" | "again"; right: number; n: number; wrong: string[] };

export function trainResult(
  marks: readonly TrainMark[],
  options?: { pass?: number; min?: number }
): TrainResult;

export interface GoldKey {
  id: string;
  by: string;
}

export interface PlantedEntry {
  id: string;
  test?: true;
}

export function plant(
  queue: readonly string[],
  keys: readonly GoldKey[],
  options: { every?: number; user: string; project: string; seen?: readonly string[] }
): PlantedEntry[];

export function forBrowser(queue: readonly PlantedEntry[]): Array<{ id: string }>;

export function wilson(k: number, n: number, z?: number): [number, number];

export interface WatchResult {
  right: number;
  n: number;
  lo: number;
  hi: number;
  state: "early" | "talk" | "good" | "unsure";
}

export function watch(
  right: number,
  n: number,
  options?: { pass?: number; min?: number }
): WatchResult;

export function words(text: string): string[];

export interface LabeledTextRow {
  text: string;
  label: string;
}

export function bayes(
  rows: readonly LabeledTextRow[],
  labels: readonly string[]
): (text: string) => Record<string, number>;

export function doubt(probabilities: Record<string, number>): number;

export function agreementSet(
  ids: readonly string[],
  options: { size: number; project: string }
): Set<string>;

export function order<T extends { id: string }>(
  items: readonly T[],
  options: { fixed: Set<string>; scoreOf?: (item: T) => number; each?: number }
): Array<T & { doubt?: number; why: "acak" | "ragu" }>;

export function readyToOrder(
  rows: readonly LabeledTextRow[],
  labels: readonly string[],
  options?: { per?: number }
): { ok: boolean; n: Record<string, number> };

export const EVENTS: readonly string[];

export interface LessonHint {
  when: Record<string, unknown>;
  say: string;
}

export interface LessonStep {
  target: string;
  say: string;
  show?: Record<string, unknown>;
  wait: {
    event: string;
    is?: Record<string, unknown>;
  };
  hints?: LessonHint[];
}

export interface Lesson {
  lesson: 1;
  id: string;
  role: "annotator" | "reviewer" | "organizer" | "admin";
  title: string;
  minutes: number;
  steps: LessonStep[];
}

export interface LessonState {
  id: string;
  at: number;
  tries: number;
  shown: number[];
  done: boolean;
  hint?: string | null;
}

export function readLesson(lesson: unknown, targets?: readonly string[]): string[];
export function startLesson(lesson: Lesson): LessonState;
export function advance(
  lesson: Lesson,
  state: LessonState,
  event: { event: string; data?: Record<string, unknown> }
): LessonState;
