import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  createAppendRevision,
  createId,
  extractQuote,
  isEmptyTag,
  labellerFields,
  missingTags,
  toCodePoints,
  type AnswerPayload,
  type Item,
  type RevisionFlag,
  type TagValues
} from "@sorot/core";
import { exportSorotJson } from "@sorot/format";
import { useAppStore } from "../../app/store";
import { LabelModeSwitch } from "../../ui/LabelModeSwitch";
import { Button, Card } from "../../ui/primitives";
import { RowNav, useLastSeen } from "../../ui/RowNav";
import { ImageCanvas, type CanvasBox, type CanvasPolygon } from "../image/ImageCanvas";
import { LabelPalette, useLabelOrder } from "../labeling/LabelPalette";
import { RowRail } from "../labeling/RowRail";
import { Shortcuts, isTyping } from "../labeling/Shortcuts";
import { AudioStage, PdfStage, VideoStage, type TimedSegment, type VideoBox } from "../media/MediaStages";
import { RowThreads } from "../discuss/Discussion";
import { TagInput } from "../tags/Tags";

function wordTokensWithOffsets(text: string): Array<{ word: string; start: number; end: number }> {
  const out: Array<{ word: string; start: number; end: number }> = [];
  const cps = toCodePoints(text);
  let i = 0;
  while (i < cps.length) {
    while (i < cps.length && /\s/.test(cps[i]!)) i += 1;
    if (i >= cps.length) break;
    const start = i;
    while (i < cps.length && !/\s/.test(cps[i]!)) i += 1;
    out.push({ word: cps.slice(start, i).join(""), start, end: i });
  }
  return out;
}

const SAVE_LABEL: Record<string, string | undefined> = {
  dirty: "verify:saveDirty",
  saving: "verify:saveSaving",
  saved: "common:saved",
  error: "verify:saveError"
};

const TEXT_KEYS = [
  ["1-9", "label"],
  ["J K", "rows"],
  ["Ctrl Z", "undo"],
  ["Ctrl Enter", "submit"]
] as const;

function textOf(item: Item): string {
  if (typeof item.content.text === "string") return item.content.text;
  if (typeof item.content.fileName === "string") return item.content.fileName;
  if (typeof item.content.instruction === "string") return item.content.instruction;
  return item.externalId ?? item.id.slice(-6);
}

function mediaSrc(item: Item, key: string): string {
  return typeof item.content[key] === "string" ? String(item.content[key]) : "";
}

export function TextWorkbench() {
  const { t } = useTranslation();
  const store = useAppStore();
  const {
    activeProjectId, projects, items, revisions, labelSets, guidelines, templates,
    actorId, actorName, workspace, members, decisions, threads, sampleFieldRevisions,
    recipes, quarantineRows, appendRevision, labelMode, openProject
  } = store;
  const advanced = labelMode === "advanced";

  const project = projects.find((p) => p.id === activeProjectId) ?? null;
  const activeLabelSet = labelSets[labelSets.length - 1];
  const activeGuideline = guidelines[guidelines.length - 1];
  const activeTemplate = activeProjectId ? templates[activeProjectId] : undefined;

  const [itemIndex, setItemIndex] = useState(0);
  const [suggestions, setSuggestions] = useState<unknown[]>([]);
  const [activeLabelId, setActiveLabelId] = useState("");
  const [anchorWordIdx, setAnchorWordIdx] = useState<number | null>(null);
  const [selectedSpanIds, setSelectedSpanIds] = useState<string[]>([]);
  const [draftPayloads, setDraftPayloads] = useState<AnswerPayload[]>([]);
  const [undoStack, setUndoStack] = useState<AnswerPayload[][]>([]);
  const [redoStack, setRedoStack] = useState<AnswerPayload[][]>([]);
  const [unsure, setUnsure] = useState(false);
  const [skipOpen, setSkipOpen] = useState(false);
  const [skipReason, setSkipReason] = useState("");
  const [writeText, setWriteText] = useState("");
  const [qaQuestion, setQaQuestion] = useState("");
  const [qaAnswer, setQaAnswer] = useState("");
  const [qaUnanswerable, setQaUnanswerable] = useState(false);
  const [scaleVal, setScaleVal] = useState(3);
  const [prefer, setPrefer] = useState<0 | 1 | null>(null);
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [saveStatus, setSaveStatus] = useState<"idle" | "dirty" | "saving" | "saved" | "error">("idle");
  const [submitting, setSubmitting] = useState(false);
  const [tagValues, setTagValues] = useState<TagValues>({});
  const [unsent, setUnsent] = useState(false);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [page, setPage] = useState(1);
  const [pointDraft, setPointDraft] = useState<Array<[number, number, 0 | 1 | 2]>>([]);
  const [charMode, setCharMode] = useState(false);
  const [relationLabel, setRelationLabel] = useState("");
  const [slice, setSlice] = useState(0);
  const [treeQuery, setTreeQuery] = useState("");
  const [drawTool, setDrawTool] = useState<"box" | "polygon" | "hole" | "mask" | "point">("box");

  const saveChain = useRef<Promise<unknown>>(Promise.resolve());
  const changeCount = useRef(0);
  const shownItem = useRef<string | null>(null);
  const openedAt = useRef(Date.now());

  const labels = (activeLabelSet?.labels ?? []).filter((l) => !l.archived);
  const item = items[itemIndex] ?? null;
  const itemIds = useMemo(() => items.map((i) => i.id), [items]);
  const lastSeen = useLastSeen(`${activeProjectId}:${actorId}`, itemIds, itemIndex);
  const itemText = typeof item?.content.text === "string" ? item.content.text : "";
  const pairText = typeof item?.content.text_b === "string" ? item.content.text_b : "";
  const draftSource = typeof item?.content.draft === "string" ? item.content.draft : "";
  const tokens = useMemo(() => wordTokensWithOffsets(itemText), [itemText]);
  const answers = activeTemplate?.answers ?? [];
  const primaryType = answers[0]?.type ?? "highlight";
  const content = activeTemplate?.content ?? [];
  const has = (type: string) => answers.some((a) => a.type === type) || primaryType === type;
  const picksClass = has("choice") || has("tree") || (!has("highlight") && !has("box") && !has("polygon") && labels.length > 0 && answers.length === 1 && primaryType === "choice");
  const writesText = ["write", "correction", "caption", "turns"].includes(primaryType) || has("write") || has("caption");
  const draws = content.includes("image") || ["box", "polygon", "keypoints", "mask", "transcribe", "fields", "contours"].includes(primaryType);
  const imageSrc = item ? mediaSrc(item, "image") || mediaSrc(item, "volume") : "";
  const audioSrc = item ? mediaSrc(item, "audio") || mediaSrc(item, "signal") : "";
  const videoSrc = item ? mediaSrc(item, "video") : "";
  const pdfSrc = item ? mediaSrc(item, "pdf") : "";
  const activeLabel = labels.find((l) => l.id === activeLabelId) ?? labels[0];
  const { ordered, pins, togglePin } = useLabelOrder(activeProjectId, labels);

  useEffect(() => {
    if (!activeLabelId && labels[0]) setActiveLabelId(labels[0].id);
  }, [activeLabelId, labels]);

  useEffect(() => {
    if (!item || !useAppStore.getState().store.capabilities.auth) {
      setSuggestions([]);
      return;
    }
    void fetch(`/api/store/items/${item.id}/suggestions`, { credentials: "include" })
      .then((res) => (res.ok ? res.json() : { suggestions: [] }))
      .then((body: { suggestions?: unknown[] }) => setSuggestions(body.suggestions ?? []))
      .catch(() => setSuggestions([]));
  }, [item]);

  useEffect(() => {
    if (!item) return;
    const actorRevs = revisions.filter((r) => r.itemId === item.id && r.actorId === actorId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const latest = actorRevs[actorRevs.length - 1];
    const saved = latest?.payload ?? [];
    setDraftPayloads(saved.filter((p) => p.type !== "sample_tags" && p.type !== "text" && p.type !== "qa" && p.type !== "prefer"));
    setUnsure(latest?.flags.includes("unsure") ?? false);
    setAnchorWordIdx(null);
    setSelectedSpanIds([]);
    setUndoStack([]);
    setRedoStack([]);
    setWarningMsg(null);
    setPointDraft([]);
    setPage(1);
    const text = saved.find((p) => p.type === "text" || p.type === "reply");
    setWriteText(text && (text.type === "text" || text.type === "reply") ? text.text : draftSource);
    const qa = saved.find((p) => p.type === "qa");
    setQaQuestion(qa?.type === "qa" ? qa.question : typeof item.content.question === "string" ? item.content.question : "");
    setQaAnswer(qa?.type === "qa" ? qa.answer : "");
    setQaUnanswerable(qa?.type === "qa" ? qa.unanswerable : false);
    const choice = saved.find((p) => p.type === "prefer");
    setPrefer(choice?.type === "prefer" ? choice.choice : null);
    const fields = saved.find((p) => p.type === "fields");
    setFieldValues(fields?.type === "fields" ? Object.fromEntries(Object.entries(fields.entries).map(([k, v]) => [k, v.value])) : {});
    const tags = saved.find((p) => p.type === "sample_tags");
    setTagValues(tags?.type === "sample_tags" ? tags.values : {});
    setUnsent(false);
    const scale = saved.find((p) => p.type === "scale");
    setScaleVal(scale?.type === "scale" ? scale.value : 3);
    setSaveStatus("idle");
    shownItem.current = item.id;
    openedAt.current = Date.now();
  }, [item?.id, actorId, draftSource]);

  const saved = useRef(new Map<string, string>());
  const latestParentId = (itemId: string): string | null => {
    const now = useAppStore.getState();
    const left = now.activeProjectId !== project?.id;
    const own = saved.current.get(`${actorId}:${itemId}`);
    if (left && own) return own;
    const actorRevs = (left ? revisions : now.revisions)
      .filter((r) => r.itemId === itemId && r.actorId === actorId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return actorRevs[actorRevs.length - 1]?.id ?? null;
  };

  const touch = () => {
    changeCount.current += 1;
    setSaveStatus("dirty");
  };

  const remember = (next: AnswerPayload[]) => {
    setUndoStack((prev) => [...prev, draftPayloads]);
    setRedoStack([]);
    setDraftPayloads(next);
    touch();
  };

  const buildPayload = (base: AnswerPayload[] = draftPayloads): AnswerPayload[] => {
    const out = [...base];
    if (writesText && writeText.trim()) {
      out.push({
        type: primaryType === "turns" ? "reply" : "text",
        ...(primaryType === "turns" ? {} : { name: primaryType === "caption" ? "caption" : primaryType, links: [] }),
        text: writeText,
        origin: draftSource && writeText === draftSource ? "model" : "human",
        ...(draftSource ? { initialDraft: draftSource } : {})
      } as AnswerPayload);
    }
    if ((has("qa") || primaryType === "qa") && qaQuestion.trim()) {
      out.push({ type: "qa", id: createId(), question: qaQuestion.trim(), answer: qaUnanswerable ? "" : qaAnswer, unanswerable: qaUnanswerable });
    }
    if (has("scale") || primaryType === "scale") out.push({ type: "scale", name: "similarity", value: scaleVal });
    if (has("compare") && prefer !== null) {
      out.push({ type: "prefer", choice: prefer, reason: "better", marks: [], rubric: {}, note: "", displayOrder: [0, 1] });
    }
    if (has("fields")) {
      out.push({
        type: "fields",
        entries: Object.fromEntries(Object.entries(fieldValues).map(([k, value]) => [k, { value }]))
      });
    }
    if (Object.values(tagValues).some((v) => !isEmptyTag(v))) out.push({ type: "sample_tags", values: tagValues });
    return out;
  };

  const save = (kind: "draft" | "undo" | "submit", payload: AnswerPayload[], flags: RevisionFlag[], reason: string | null = null) => {
    if (!item || !project) return Promise.resolve();
    const itemId = item.id;
    const version = changeCount.current;
    const seconds = Math.max(1, Math.round((Date.now() - openedAt.current) / 1000));
    const run = async () => {
      const show = (status: "saving" | "saved" | "error") => {
        if (shownItem.current === itemId && changeCount.current === version) setSaveStatus(status);
      };
      show("saving");
      try {
        const revision = createAppendRevision({
          projectId: project.id,
          itemId,
          actorId,
          parentId: latestParentId(itemId),
          kind,
          labelSetVersion: project.activeLabelSetVersion,
          guidelineVersion: project.activeGuidelineVersion,
          seconds,
          payload,
          flags,
          skipReason: reason
        });
        await appendRevision(revision);
        saved.current.set(`${actorId}:${itemId}`, revision.id);
        show("saved");
      } catch (err) {
        show("error");
        throw err;
      }
    };
    const result = saveChain.current.then(run, run);
    saveChain.current = result.catch(() => undefined);
    return result;
  };
  const saveDraft = () => void save("draft", buildPayload(), unsure ? ["unsure"] : []).catch(() => undefined);

  useEffect(() => {
    if (saveStatus !== "dirty" || submitting) return;
    const timer = setTimeout(saveDraft, 1000);
    return () => clearTimeout(timer);
  });

  const onLeave = useRef<() => void>(() => undefined);
  onLeave.current = () => {
    if ((saveStatus === "dirty" || saveStatus === "error") && !submitting) saveDraft();
  };
  useEffect(() => () => onLeave.current(), []);

  const handleUndo = async () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setRedoStack((prev) => [...prev, draftPayloads]);
    setDraftPayloads(last);
    setUndoStack((prev) => prev.slice(0, -1));
    changeCount.current += 1;
    await save("undo", buildPayload(last), unsure ? ["unsure"] : []).catch(() => undefined);
  };
  const handleRedo = () => {
    const next = redoStack[redoStack.length - 1];
    if (!next) return;
    setUndoStack((prev) => [...prev, draftPayloads]);
    setDraftPayloads(next);
    setRedoStack((prev) => prev.slice(0, -1));
    touch();
  };

  const goTo = (index: number) => {
    if (saveStatus === "dirty" || saveStatus === "error") saveDraft();
    setItemIndex(index);
  };

  const addSpan = (start: number, end: number) => {
    if (!activeLabelId || end <= start) return;
    remember([
      ...draftPayloads,
      { type: "span", id: createId(), label: activeLabelId, start, end, quote: extractQuote(itemText, start, end), origin: "human" }
    ]);
  };

  const handleWordClick = (wordIdx: number) => {
    if (!tokens[wordIdx]) return;
    if (anchorWordIdx === null) {
      setAnchorWordIdx(wordIdx);
      return;
    }
    const lo = Math.min(anchorWordIdx, wordIdx);
    const hi = Math.max(anchorWordIdx, wordIdx);
    addSpan(tokens[lo]!.start, tokens[hi]!.end);
    setAnchorWordIdx(null);
  };

  const handlePickClass = (labelId: string) => {
    setActiveLabelId(labelId);
    if (!picksClass && primaryType !== "choice" && primaryType !== "tree") return;
    remember([
      ...draftPayloads.filter((p) => p.type !== "class" && p.type !== "tree"),
      primaryType === "tree"
        ? { type: "tree", label: labelId, path: [labelId] }
        : { type: "class", label: labelId, origin: "human" }
    ]);
  };

  const handleSubmit = async (skipped = false) => {
    if (!item || !project || submitting) return;
    if (unsent) return setWarningMsg(t("discuss:unsent"));
    // A skipped row has no answer, so its tags may stay empty.
    if (!skipped && missingTags(activeLabelSet?.sampleFields ?? [], tagValues).length > 0) return setWarningMsg(t("work:missingRequiredTag"));
    setSubmitting(true);
    try {
      const flags: RevisionFlag[] = [];
      if (unsure) flags.push("unsure");
      if (skipped) flags.push("skipped");
      await save("submit", buildPayload(), flags, skipped ? skipReason : null);
      setSkipOpen(false);
      setSkipReason("");
      setWarningMsg(null);
      if (itemIndex < items.length - 1) setItemIndex((i) => i + 1);
      else if (useAppStore.getState().store.capabilities.auth && useAppStore.getState().role === "annotator") {
        await useAppStore.getState().claimNextBatch();
        setItemIndex(0);
      }
    } catch {
      setWarningMsg(t("verify:saveError"));
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void handleSubmit(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else void handleUndo();
        return;
      }
      if (isTyping(e.target) || e.repeat) return;
      if (e.key === "?" && advanced) setHelp((v) => !v);
      if (e.key.toLowerCase() === "r") {
        setUnsure((u) => !u);
        touch();
      } else if (e.key.toLowerCase() === "s") setSkipOpen(true);
      else if (/^[1-9]$/.test(e.key)) {
        const lbl = (advanced ? ordered : labels)[Number(e.key) - 1];
        if (lbl) handlePickClass(lbl.id);
      } else if (advanced && (e.key.toLowerCase() === "j" || e.key.toLowerCase() === "k")) {
        const next = itemIndex + (e.key.toLowerCase() === "j" ? 1 : -1);
        if (items[next]) goTo(next);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const handleExportSorotJson = () => {
    if (!project || !workspace || !activeTemplate) return;
    const raw = exportSorotJson({
      format_version: 1,
      position_unit: "unicode_code_point",
      exportedAt: new Date().toISOString(),
      workspace, project, template: activeTemplate, members, labelSetVersions: labelSets, guidelineVersions: guidelines,
      items, assignments: [], revisions, decisions, sampleFieldRevisions, threads, importRecipes: recipes, quarantineRows
    });
    const blob = new Blob([raw], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${actorName.toLowerCase()}.sorot.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!project) return null;
  if (items.length === 0) {
    return (
      <Card>
        <h2 style={{ fontSize: "20px", marginBottom: "6px" }}>{t("overview:noDataTitle")}</h2>
        <p style={{ marginBottom: "14px" }}>{t("overview:noDataBody")}</p>
        {activeProjectId && (
          <Button variant="primary" onClick={() => void openProject(activeProjectId, "data")}>
            {t("overview:addData")}
          </Button>
        )}
      </Card>
    );
  }
  if (!item) return <Card>{t("work:emptyQueue")}</Card>;

  const spans = draftPayloads.filter((p) => p.type === "span");
  const picked = spans.find((s) => s.id === selectedSpanIds.at(-1));
  const boxes: CanvasBox[] = draftPayloads.flatMap((p) => {
    if (p.type === "bbox") {
      const lbl = labels.find((l) => l.id === p.label);
      return [{ id: p.id, x: p.x, y: p.y, w: p.w, h: p.h, label: lbl?.name ?? p.label, color: lbl?.color ?? "#FFE94D" }];
    }
    if (p.type === "obb") {
      const lbl = labels.find((l) => l.id === p.label);
      return [{ id: p.id, x: p.cx - p.w / 2, y: p.cy - p.h / 2, w: p.w, h: p.h, angle: p.angle, label: lbl?.name ?? p.label, color: lbl?.color ?? "#FFE94D" }];
    }
    if (p.type === "region" && p.shape.kind === "bbox") {
      return [{ id: p.id, x: p.shape.x, y: p.shape.y, w: p.shape.w, h: p.shape.h, label: p.kind, color: activeLabel?.color ?? "#FFE94D" }];
    }
    if (p.type === "pages" && p.page === page && p.x !== undefined && p.w !== undefined && p.h !== undefined && p.y !== undefined) {
      return [{ id: p.id, x: p.x, y: p.y, w: p.w, h: p.h, label: p.label, color: activeLabel?.color ?? "#FFE94D" }];
    }
    return [];
  });
  const polygons: CanvasPolygon[] = draftPayloads.flatMap((p) => {
    if (p.type === "polygon") {
      const lbl = labels.find((l) => l.id === p.label);
      return [{ id: p.id, label: lbl?.name ?? p.label, color: lbl?.color ?? "#FFE94D", points: p.rings[0] ?? [], holes: p.rings.slice(1) }];
    }
    if (p.type === "contour") {
      const key = p.keys[0];
      return key ? [{ id: p.id, label: p.label, color: activeLabel?.color ?? "#7FD0FF", points: key.points }] : [];
    }
    return [];
  });
  const segments: TimedSegment[] = draftPayloads.flatMap((p) =>
    p.type === "segment" ? [{ id: p.id, start: p.start, end: p.end, label: p.label ?? "", text: p.text ?? "" }] : []
  );
  const videoBoxes: VideoBox[] = draftPayloads.flatMap((p) => {
    if (p.type !== "track") return [];
    const lbl = labels.find((l) => l.id === p.label);
    return p.keys.map((k) => ({ id: `${p.id}:${k.f}`, label: lbl?.name ?? p.label, color: lbl?.color ?? "#FFE94D", t: k.f, x: k.x, y: k.y, w: k.w, h: k.h }));
  });
  const counts = new Map<string, number>();
  for (const p of draftPayloads) {
    if ("label" in p && typeof p.label === "string") counts.set(p.label, (counts.get(p.label) ?? 0) + 1);
  }

  const setBoxes = (next: CanvasBox[]) => {
    const kept = draftPayloads.filter((p) => p.type !== "bbox" && p.type !== "obb" && !(p.type === "region" && p.shape.kind === "bbox"));
    const mapped: AnswerPayload[] = next.map((b) =>
      primaryType === "transcribe"
        ? { type: "region", id: b.id, shape: { kind: "bbox", x: b.x, y: b.y, w: b.w, h: b.h }, text: "", kind: b.label, order: 1, unreadable: false }
        : b.angle
          ? { type: "obb", id: b.id, label: labels.find((l) => l.name === b.label)?.id ?? activeLabelId, cx: b.x + b.w / 2, cy: b.y + b.h / 2, w: b.w, h: b.h, angle: b.angle }
          : { type: "bbox", id: b.id, label: labels.find((l) => l.name === b.label)?.id ?? activeLabelId, x: b.x, y: b.y, w: b.w, h: b.h }
    );
    remember([...kept, ...mapped]);
  };

  const canvasLabels = { fit: t("work:media.fit"), zoomIn: t("work:media.zoomIn"), zoomOut: t("work:media.zoomOut"), missing: t("work:media.missing") };
  const tool = primaryType === "keypoints" ? "point" : primaryType === "mask" ? "mask" : primaryType === "polygon" || primaryType === "contours" ? drawTool === "hole" ? "hole" : "polygon" : "box";
  const masks = draftPayloads.flatMap((p) => (p.type === "mask" ? [{ id: p.id, label: p.label, color: activeLabel?.color ?? "#FFE94D", width: p.width, height: p.height, counts: p.counts }] : []));
  const slices = Array.isArray(item?.content.slices) ? (item!.content.slices as string[]) : [];
  const volumeSrc = slices[slice] ?? imageSrc;

  const stage = (
    <>
      {draws && (
        <>
        {(primaryType === "polygon" || primaryType === "contours") && (
          <div style={{ display: "flex", gap: "8px", marginBottom: "8px" }}>
            <Button aria-pressed={drawTool !== "hole"} onClick={() => setDrawTool("polygon")}>{t("work:drawPolygon")}</Button>
            <Button aria-pressed={drawTool === "hole"} onClick={() => setDrawTool("hole")}>{t("work:drawHole")}</Button>
          </div>
        )}
        {slices.length > 0 && (
          <label>
            {t("work:slice")}
            <input type="range" min={0} max={slices.length - 1} value={slice} onChange={(e) => setSlice(Number(e.target.value))} />
            {slice + 1}/{slices.length}
          </label>
        )}
        <ImageCanvas
          src={volumeSrc}
          boxes={boxes}
          polygons={polygons}
          masks={masks}
          marks={pointDraft.map((pt, i) => ({ id: String(i), x: pt[0], y: pt[1], label: "", color: activeLabel?.color ?? "#FFE94D" }))}
          tool={tool}
          label={activeLabel?.name ?? ""}
          color={activeLabel?.color ?? "#FFE94D"}
          labels={canvasLabels}
          onBoxes={setBoxes}
          onPolygons={(next) => {
            const kept = draftPayloads.filter((p) => p.type !== "polygon" && p.type !== "contour");
            remember([
              ...kept,
              ...next.map((shape) =>
                primaryType === "contours"
                  ? { type: "contour" as const, id: shape.id, label: shape.label, keys: [{ z: 0, points: shape.points }] }
                  : { type: "polygon" as const, id: shape.id, label: labels.find((l) => l.name === shape.label)?.id ?? activeLabelId, rings: [shape.points, ...(shape.holes ?? [])] }
              )
            ]);
          }}
          onMasks={(next) => {
            remember([
              ...draftPayloads.filter((p) => p.type !== "mask"),
              ...next.map((mask) => ({ type: "mask" as const, id: mask.id, label: labels.find((l) => l.name === mask.label)?.id ?? activeLabelId, width: mask.width, height: mask.height, counts: mask.counts }))
            ]);
          }}
          onMark={(point) => {
            const names = answers.find((a) => a.type === "keypoints")?.points ?? [];
            const next = [...pointDraft, [point.x, point.y, 2] as [number, number, 2]];
            if (names.length > 0 && next.length >= names.length) {
              remember([...draftPayloads, { type: "keypoints", id: createId(), label: activeLabelId, points: next }]);
              setPointDraft([]);
            } else setPointDraft(next);
          }}
        />
        </>
      )}
      {audioSrc && (
        <AudioStage
          src={audioSrc}
          segments={segments}
          label={activeLabel?.name ?? ""}
          onChange={(next) => {
            remember([
              ...draftPayloads.filter((p) => p.type !== "segment"),
              ...next.map((s) => ({ type: "segment" as const, id: s.id, start: s.start, end: s.end, label: s.label, text: s.text }))
            ]);
          }}
        />
      )}
      {videoSrc && (
        <VideoStage
          src={videoSrc}
          boxes={videoBoxes}
          label={activeLabel?.name ?? ""}
          color={activeLabel?.color ?? "#FFE94D"}
          onChange={(next) => {
            const tracks = new Map<string, AnswerPayload>();
            for (const box of next) {
              const id = box.id.split(":")[0] ?? box.id;
              const prev = tracks.get(id);
              const key = { f: Math.round(box.t * 10), x: box.x, y: box.y, w: Math.max(2, box.w), h: Math.max(2, box.h) };
              if (prev?.type === "track") tracks.set(id, { ...prev, keys: [...prev.keys, key].sort((a, b) => a.f - b.f) });
              else tracks.set(id, { type: "track", id, label: labels.find((l) => l.name === box.label)?.id ?? activeLabelId, keys: [key], off: [] });
            }
            remember([...draftPayloads.filter((p) => p.type !== "track"), ...tracks.values()]);
          }}
        />
      )}
      {pdfSrc && (
        <PdfStage
          src={pdfSrc}
          page={page}
          onPage={(next) => setPage(next)}
          boxes={boxes}
          label={activeLabel?.name ?? ""}
          color={activeLabel?.color ?? "#FFE94D"}
          onBoxes={(next) => {
            remember([
              ...draftPayloads.filter((p) => p.type !== "pages"),
              ...next.map((b) => ({ type: "pages" as const, id: b.id, label: b.label, page, x: b.x, y: b.y, w: b.w, h: b.h }))
            ]);
          }}
        />
      )}
      {content.includes("cloud") && <p>{t("work:media.cloud")}</p>}

      {writesText && (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          {itemText && <p style={{ fontSize: "18px", background: "var(--sorot-paper)", padding: "12px", borderRadius: "10px" }}>{itemText}</p>}
          {typeof item.content.instruction === "string" && <p>{item.content.instruction}</p>}
          {Array.isArray(item.content.messages) && (
            <ol>
              {(item.content.messages as Array<{ role?: string; text?: string }>).map((m, i) => (
                <li key={i}>{`${m.role ?? ""}: ${m.text ?? ""}`}</li>
              ))}
            </ol>
          )}
          {draftSource && <p style={{ border: "2px dashed var(--sorot-ink)", padding: "10px", borderRadius: "10px" }}>{draftSource}</p>}
          <textarea className="sorot-input" rows={5} value={writeText} placeholder={t("work:writeHere")} onChange={(e) => { setWriteText(e.target.value); touch(); }} />
        </div>
      )}

      {!writesText && itemText && (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <p style={{ fontSize: "13px", fontWeight: 600 }}>{t(advanced ? "work:media.dragWords" : "work:selectWordsHint")}</p>
          {has("highlight") && (
            <label className="sorot-check">
              <input type="checkbox" checked={charMode} onChange={(e) => setCharMode(e.target.checked)} />
              {t("work:charSelect")}
            </label>
          )}
          {charMode ? (
            <p
              style={{ fontSize: "20px", lineHeight: 2, userSelect: "text" }}
              onMouseUp={() => {
                const sel = window.getSelection();
                if (!sel || sel.isCollapsed) return;
                const text = itemText;
                const quote = sel.toString();
                const start = text.indexOf(quote);
                if (start >= 0) addSpan(start, start + quote.length);
              }}
            >
              {itemText}
            </p>
          ) : (
          <WordLine
            tokens={tokens}
            spans={spans}
            labels={labels}
            anchor={anchorWordIdx}
            onClick={handleWordClick}
            onDrag={(from, to) => {
              const lo = Math.min(from, to);
              const hi = Math.max(from, to);
              addSpan(tokens[lo]!.start, tokens[hi]!.end);
              setAnchorWordIdx(null);
            }}
          />
          )}
        </div>
      )}

      {pairText && (
        <div style={{ padding: "10px", background: "var(--sorot-paper)", borderRadius: "10px" }}>
          <p style={{ fontSize: "16px" }}>{pairText}</p>
          <label style={{ fontSize: "13px", fontWeight: 600, display: "block", marginTop: "8px" }}>
            {t("work:similarity")}
            <input type="range" min={1} max={5} value={scaleVal} onChange={(e) => { setScaleVal(Number(e.target.value)); touch(); }} /> {scaleVal}
          </label>
        </div>
      )}

      {has("compare") && Array.isArray(item.content.responses) && (
        <div style={{ display: "grid", gap: "8px" }}>
          {(item.content.responses as string[]).map((text, i) => (
            <button key={i} type="button" className="sorot-pii-choice" aria-pressed={prefer === i} onClick={() => { setPrefer(i as 0 | 1); touch(); }}>
              {text}
            </button>
          ))}
        </div>
      )}

      {(has("qa") || primaryType === "qa") && (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <input className="sorot-input" placeholder={t("work:question")} value={qaQuestion} onChange={(e) => { setQaQuestion(e.target.value); touch(); }} />
          <label style={{ fontSize: "13px", display: "flex", gap: "6px", alignItems: "center" }}>
            <input type="checkbox" checked={qaUnanswerable} onChange={(e) => { setQaUnanswerable(e.target.checked); if (e.target.checked) setQaAnswer(""); touch(); }} />
            {t("work:unanswerable")}
          </label>
          <input className="sorot-input" placeholder={t("work:answer")} value={qaAnswer} disabled={qaUnanswerable} onChange={(e) => { setQaAnswer(e.target.value); touch(); }} />
        </div>
      )}

      {has("fields") && (
        <div style={{ display: "grid", gap: "8px" }}>
          {(answers.find((a) => a.type === "fields")?.options ?? []).map((opt) => {
            const name = typeof opt === "string" ? opt : opt.name;
            return (
              <label key={name} style={{ fontSize: "13px", fontWeight: 600 }}>
                {name}
                <input className="sorot-input" value={fieldValues[name] ?? ""} onChange={(e) => { setFieldValues({ ...fieldValues, [name]: e.target.value }); touch(); }} />
              </label>
            );
          })}
        </div>
      )}

      {spans.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
          {spans.map((s) => (
            <span key={s.id} style={{ display: "inline-flex", gap: "4px", padding: "3px 8px", borderRadius: "8px", border: selectedSpanIds.includes(s.id) ? "2px solid var(--sorot-ink)" : "1px solid var(--sorot-border)", background: labels.find((l) => l.id === s.label)?.color ?? "var(--sorot-paper)" }}>
              <button type="button" onClick={() => setSelectedSpanIds((prev) => (prev.includes(s.id) ? prev.filter((x) => x !== s.id) : [...prev, s.id].slice(-2)))} style={{ background: "none", border: "none", cursor: "pointer", fontWeight: 600 }}>
                {labels.find((l) => l.id === s.label)?.name ?? s.label}: {s.quote}
              </button>
              <button type="button" aria-label={t("common:delete")} onClick={() => remember(draftPayloads.filter((p) => !(p.type === "span" && p.id === s.id)))} style={{ background: "none", border: "none", cursor: "pointer", fontWeight: 700 }}>×</button>
            </span>
          ))}
        </div>
      )}
      {has("relation") && selectedSpanIds.length === 2 && (
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
          <span>{t("work:relationHint")}</span>
          <select className="sorot-input" style={{ width: "auto" }} value={relationLabel} onChange={(e) => setRelationLabel(e.target.value)}>
            <option value="">{t("work:addRelation")}</option>
            {(answers.find((a) => a.type === "relation")?.options ?? []).map((opt) => {
              const name = typeof opt === "string" ? opt : opt.name;
              const id = typeof opt === "string" ? opt : opt.id;
              return <option key={id} value={id}>{name}</option>;
            })}
          </select>
          <Button
            disabled={!relationLabel}
            onClick={() => {
              remember([...draftPayloads, { type: "relation", id: createId(), from: selectedSpanIds[0]!, to: selectedSpanIds[1]!, label: relationLabel }]);
              setSelectedSpanIds([]);
            }}
          >
            {t("work:addRelation")}
          </Button>
        </div>
      )}
      {draftPayloads.filter((p) => p.type === "relation").map((rel) => (
        rel.type === "relation" ? <p key={rel.id}>{`${spans.find((s) => s.id === rel.from)?.quote ?? rel.from} → ${spans.find((s) => s.id === rel.to)?.quote ?? rel.to}: ${rel.label}`}</p> : null
      ))}
      {has("tree") && (
        <div>
          <input className="sorot-input" placeholder={t("work:treeSearch")} value={treeQuery} onChange={(e) => setTreeQuery(e.target.value)} />
          <p style={{ fontSize: "12px" }}>{t("work:treeStopHint")}</p>
          {(answers.find((a) => a.type === "tree")?.options ?? []).map((opt) => {
            const node = typeof opt === "string" ? { id: opt, name: opt, children: [] } : opt;
            const kids = (node.children ?? []).filter((child) => {
              const name = typeof child === "string" ? child : child.name;
              return !treeQuery || name.toLowerCase().includes(treeQuery.toLowerCase()) || node.name.toLowerCase().includes(treeQuery.toLowerCase());
            });
            if (treeQuery && kids.length === 0 && !node.name.toLowerCase().includes(treeQuery.toLowerCase())) return null;
            return (
              <div key={node.id} style={{ marginTop: "6px" }}>
                <Button onClick={() => remember([{ type: "tree", label: node.id, path: [node.id] }])}>{node.name}</Button>
                {kids.map((child) => {
                  const id = typeof child === "string" ? child : child.id;
                  const name = typeof child === "string" ? child : child.name;
                  return <Button key={id} onClick={() => remember([{ type: "tree", label: id, path: [node.id, id] }])}>{name}</Button>;
                })}
              </div>
            );
          })}
        </div>
      )}
    </>
  );

  const tools = (
    <>
      {advanced ? (
        <LabelPalette ordered={ordered} pins={pins} active={activeLabelId} counts={counts} onPick={handlePickClass} onPin={togglePin} />
      ) : (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
          {labels.map((lbl, idx) => (
            <button key={lbl.id} type="button" aria-pressed={activeLabelId === lbl.id} onClick={() => handlePickClass(lbl.id)} style={{ padding: "8px 12px", borderRadius: "10px", border: activeLabelId === lbl.id ? "3px solid var(--sorot-ink)" : "2px solid var(--sorot-ink)", background: lbl.color, color: "var(--sorot-on-label)", fontWeight: 700, cursor: "pointer" }}>
              {idx < 9 ? `${idx + 1}. ` : ""}
              {lbl.name}
            </button>
          ))}
        </div>
      )}
      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "14px" }}>
        <Button variant={unsure ? "primary" : "default"} onClick={() => { setUnsure((u) => !u); touch(); }}>{t("work:unsure")}</Button>
        <Button onClick={() => setSkipOpen((v) => !v)}>{t("work:skipWithReason")}</Button>
        <Button onClick={() => void handleUndo()} disabled={undoStack.length === 0}>{t("work:undo")}</Button>
        {advanced && <Button onClick={handleRedo} disabled={redoStack.length === 0}>{t("work:adv.redo")}</Button>}
      </div>
      {skipOpen && (
        <div style={{ marginTop: "10px", display: "flex", flexDirection: "column", gap: "6px" }}>
          <input className="sorot-input" placeholder={t("work:skipReasonPlaceholder")} value={skipReason} onChange={(e) => setSkipReason(e.target.value)} />
          <Button onClick={() => void handleSubmit(true)}>{t("common:confirm")}</Button>
        </div>
      )}
      <div style={{ marginTop: "14px" }}>
        <Button variant="primary" style={{ width: "100%" }} disabled={submitting} onClick={() => void handleSubmit(false)}>{t("work:submitNext")}</Button>
      </div>
      <p style={{ fontSize: "12px", marginTop: "8px" }}>{t(advanced ? "work:media.shortcuts" : "work:shortcuts")}</p>
      {labellerFields(activeLabelSet?.sampleFields ?? []).map((f) => (
        <div key={f.id} style={{ marginTop: "10px" }}>
          <TagInput
            field={f}
            value={tagValues[f.id]}
            onChange={(value) => {
              setTagValues({ ...tagValues, [f.id]: value });
              touch();
            }}
          />
        </div>
      ))}
      {item && <RowThreads key={item.id} itemId={item.id} text={itemText} range={picked ? { start: picked.start, end: picked.end } : null} onUnsent={setUnsent} />}
      {!advanced && <p style={{ fontSize: "13px", whiteSpace: "pre-wrap", marginTop: "12px" }}>{activeGuideline?.markdown ?? ""}</p>}
    </>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: advanced ? "10px" : "14px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
        <div>
          <h1 style={{ fontSize: advanced ? "19px" : "24px" }}>{project.name}</h1>
          <div style={{ fontSize: "13px" }}>
            {t("work:progress", { index: itemIndex + 1, total: items.length })}
            {SAVE_LABEL[saveStatus] ? ` · ${t(SAVE_LABEL[saveStatus]!)}` : ""}
          </div>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <Button onClick={handleExportSorotJson}>{t("work:exportMine")}</Button>
          <RowNav index={itemIndex} total={items.length} lastSeen={lastSeen} disabled={submitting} onGo={goTo} />
          <LabelModeSwitch />
        </div>
      </div>
      {project.blindMode && <div style={{ fontSize: "13px", fontWeight: 600 }}>{t("work:blindNotice")}</div>}
      {suggestions.length > 0 && (
        <Card>
          <strong>{t("work:suggestions")}</strong>
          {suggestions.map((raw, i) => {
            const list = Array.isArray(raw) ? raw : [raw];
            return (
              <div key={i} style={{ display: "flex", gap: "8px", marginTop: "8px" }}>
                <Button
                  onClick={() => {
                    const payloads = list.filter((item): item is AnswerPayload => Boolean(item && typeof item === "object" && "type" in item));
                    if (payloads.length > 0) remember([...draftPayloads, ...payloads]);
                    setSuggestions([]);
                  }}
                >
                  {t("work:acceptSuggestion")}
                </Button>
                <Button onClick={() => setSuggestions([])}>{t("work:ignoreSuggestions")}</Button>
              </div>
            );
          })}
        </Card>
      )}
      {warningMsg && <Card role="alert">{warningMsg}</Card>}

      {advanced ? (
        <div className="sorot-adv">
          <RowRail rows={items.map((it) => ({ id: it.id, done: revisions.some((r) => r.itemId === it.id && r.actorId === actorId && r.submittedAt), text: textOf(it) }))} index={itemIndex} disabled={submitting} onGo={goTo} />
          <div className="sorot-adv-work">
            <div className="sorot-adv-canvas">
              <div className="sorot-toolbar">
                <Button disabled={undoStack.length === 0} onClick={() => void handleUndo()}>{t("work:adv.undo")}</Button>
                <Button disabled={redoStack.length === 0} onClick={handleRedo}>{t("work:adv.redo")}</Button>
                <Button onClick={() => setHelp(true)}>{t("work:adv.shortcuts")}</Button>
              </div>
              <div className="sorot-canvas-text">{stage}</div>
            </div>
            <div className="sorot-card sorot-adv-side">{tools}</div>
          </div>
        </div>
      ) : (
        <div className="sorot-two-columns">
          <Card>{stage}</Card>
          <Card>
            <h2 style={{ fontSize: "16px", marginBottom: "8px" }}>{t("work:highlighters")}</h2>
            {tools}
          </Card>
        </div>
      )}
      <Shortcuts open={help} keys={TEXT_KEYS} onClose={() => setHelp(false)} />
    </div>
  );
}

function WordLine({
  tokens, spans, labels, anchor, onClick, onDrag
}: {
  tokens: Array<{ word: string; start: number; end: number }>;
  spans: Array<{ start: number; end: number; label: string }>;
  labels: Array<{ id: string; color: string }>;
  anchor: number | null;
  onClick: (index: number) => void;
  onDrag: (from: number, to: number) => void;
}) {
  const from = useRef<number | null>(null);
  const over = useRef<number | null>(null);
  return (
    <div
      data-testid="word-line"
      style={{ fontSize: "20px", lineHeight: 1.9, display: "flex", flexWrap: "wrap", gap: "6px" }}
      onPointerUp={() => {
        if (from.current !== null && over.current !== null && from.current !== over.current) onDrag(from.current, over.current);
        from.current = null;
        over.current = null;
      }}
    >
      {tokens.map((tok, idx) => {
        const covering = spans.filter((s) => s.start <= tok.start && s.end >= tok.end);
        const lbl = covering[0] ? labels.find((l) => l.id === covering[0]!.label) : undefined;
        return (
          <button
            key={`${tok.start}-${tok.end}`}
            type="button"
            onClick={() => onClick(idx)}
            onPointerDown={() => { from.current = idx; }}
            onPointerEnter={() => { if (from.current !== null) over.current = idx; }}
            style={{
              border: anchor === idx ? "2px solid var(--sorot-ink)" : "1px solid transparent",
              borderRadius: "6px",
              padding: "2px 6px",
              cursor: "pointer",
              background: lbl?.color ?? (anchor === idx ? "var(--sorot-active)" : "transparent"),
              color: lbl || anchor === idx ? "var(--sorot-on-label)" : "var(--sorot-ink)",
              fontSize: "20px"
            }}
          >
            {tok.word}
          </button>
        );
      })}
    </div>
  );
}
