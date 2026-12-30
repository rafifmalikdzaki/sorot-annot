import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  addPayloadCommand,
  createAppendRevision,
  createId,
  extractQuote,
  isEmptyTag,
  labellerFields,
  missingTags,
  removeSpanCommand,
  toCodePoints,
  type AnswerPayload,
  type AnnotationCommand,
  type RevisionFlag,
  type TagValues
} from "@sorot/core";
import { exportSorotJson } from "@sorot/format";
import { useAppStore } from "../../app/store";
import { Badge, Button, Card } from "../../ui/primitives";
import { RowNav, useLastSeen } from "../../ui/RowNav";
import { RowThreads } from "../discuss/Discussion";
import { useTags, useRows } from "../overview/hooks";
import { TagInput } from "../tags/Tags";
import { ImageCanvas } from "../image/ImageCanvas";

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

function wordDiff(source: string, target: string): Array<{ word: string; status: "same" | "added" | "removed" }> {
  const sWords = source.trim().split(/\s+/).filter(Boolean);
  const tWords = target.trim().split(/\s+/).filter(Boolean);
  const sSet = new Set(sWords);
  const tSet = new Set(tWords);
  const out: Array<{ word: string; status: "same" | "added" | "removed" }> = [];
  for (const w of sWords) {
    if (!tSet.has(w)) out.push({ word: w, status: "removed" });
  }
  for (const w of tWords) {
    out.push({ word: w, status: sSet.has(w) ? "same" : "added" });
  }
  return out;
}

function detectMissingNumbersAndNames(source: string, target: string): string[] {
  const nums = source.match(/\d+(?:[.,]\d+)*/g) ?? [];
  const missing: string[] = [];
  for (const num of nums) {
    if (!target.includes(num)) missing.push(num);
  }
  return [...new Set(missing)];
}

const SAVE_LABEL: Record<string, string | undefined> = {
  dirty: "work:saveDirty",
  saving: "work:saveSaving",
  saved: "common:saved",
  error: "work:saveError"
};

export function TextWorkbench() {
  const { t } = useTranslation();
  const {
    activeProjectId,
    projects,
    items,
    revisions,
    labelSets,
    guidelines,
    templates,
    actorId,
    actorName,
    workspace,
    members,
    decisions,
    threads,
    sampleFieldRevisions,
    recipes,
    quarantineRows,
    appendRevision
  } = useAppStore();

  const project = projects.find((p) => p.id === activeProjectId) ?? null;
  const activeLabelSet = labelSets[labelSets.length - 1];
  const activeGuideline = guidelines[guidelines.length - 1];
  const activeTemplate = activeProjectId ? templates[activeProjectId] : undefined;

  const [itemIndex, setItemIndex] = useState(0);
  const [activeLabelId, setActiveLabelId] = useState<string>("");
  const [anchorWordIdx, setAnchorWordIdx] = useState<number | null>(null);
  const [selectedSpanIds, setSelectedSpanIds] = useState<string[]>([]);
  const [draftPayloads, setDraftPayloads] = useState<AnswerPayload[]>([]);
  const [undoStack, setUndoStack] = useState<AnnotationCommand[]>([]);
  const [unsure, setUnsure] = useState(false);
  const [skipOpen, setSkipOpen] = useState(false);
  const [skipReason, setSkipReason] = useState("");
  const [writeText, setWriteText] = useState("");
  const [qaQuestion, setQaQuestion] = useState("");
  const [qaAnswer, setQaAnswer] = useState("");
  const [qaUnanswerable, setQaUnanswerable] = useState(false);
  const [scaleVal, setScaleVal] = useState<number>(3);
  const [treeSearch, setTreeSearch] = useState("");
  const [saveStatus, setSaveStatus] = useState<"idle" | "dirty" | "saving" | "saved" | "error">("idle");
  const [submitting, setSubmitting] = useState(false);
  const [tagValues, setTagValues] = useState<TagValues>({});
  const [unsent, setUnsent] = useState(false);
  const dragFrom = useRef<number | null>(null);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);

  // Saves run one at a time, so each revision follows the one before it.
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());
  const changeCount = useRef(0);
  const shownItem = useRef<string | null>(null);
  const openedAt = useRef(Date.now());

  const fields = activeLabelSet?.sampleFields ?? [];
  const labels = (activeLabelSet?.labels ?? []).filter((l) => !l.archived);
  const item = items[itemIndex] ?? null;
  const rows = useRows();
  const tagsOf = useTags();
  const itemIds = useMemo(() => items.map((i) => i.id), [items]);
  const lastSeen = useLastSeen(`${activeProjectId}:${actorId}`, itemIds, itemIndex);
  const itemText = typeof item?.content.text === "string" ? item.content.text : "";
  const pairText = typeof item?.content.text_b === "string" ? item.content.text_b : "";
  const draftSource = typeof item?.content.draft === "string" ? item.content.draft : "";
  const tokens = useMemo(() => wordTokensWithOffsets(itemText), [itemText]);
  const primaryType = activeTemplate?.answers[0]?.type ?? "highlight";
  // In highlighting and drawing tasks a label button only picks the marker.
  const picksClass =
    !["highlight", "relation", "qa", "box", "polygon"].includes(primaryType) ||
    (activeTemplate?.answers.some((a) => a.type === "choice" || a.type === "tree") ?? false);
  const writesText = primaryType === "write" || primaryType === "correction" || primaryType === "caption";
  const hasRelation = activeTemplate?.answers.some((a) => a.type === "relation") ?? false;
  const relOptions = activeTemplate?.answers.find((a) => a.type === "relation")?.options ?? [];

  useEffect(() => {
    if (!activeLabelId && labels[0]) {
      setActiveLabelId(labels[0].id);
    }
  }, [activeLabelId, labels]);

  // Restore latest actor revision when changing item
  useEffect(() => {
    if (!item) return;
    const actorRevs = revisions
      .filter((r) => r.itemId === item.id && r.actorId === actorId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const latest = actorRevs[actorRevs.length - 1];
    const saved = latest?.payload ?? [];
    // Typed fields live in their own inputs; buildPayload puts them back.
    setDraftPayloads(saved.filter((p) => p.type !== "sample_tags" && p.type !== "text" && p.type !== "qa"));
    setUnsure(latest?.flags.includes("unsure") ?? false);
    setAnchorWordIdx(null);
    setSelectedSpanIds([]);
    setUndoStack([]);
    setWarningMsg(null);
    const text = saved.find((p) => p.type === "text");
    setWriteText(text?.type === "text" ? text.text : draftSource);
    const qa = saved.find((p) => p.type === "qa");
    setQaQuestion(qa?.type === "qa" ? qa.question : "");
    setQaAnswer(qa?.type === "qa" ? qa.answer : "");
    setQaUnanswerable(qa?.type === "qa" ? qa.unanswerable : false);
    const tags = saved.find((p) => p.type === "sample_tags");
    setTagValues(tags?.type === "sample_tags" ? tags.values : {});
    const scale = saved.find((p) => p.type === "scale");
    setScaleVal(scale?.type === "scale" ? scale.value : 3);
    setSaveStatus("idle");
    shownItem.current = item.id;
    openedAt.current = Date.now();
  }, [item?.id, actorId, draftSource]);

  const latestParentId = (itemId: string): string | null => {
    const currentRevs = useAppStore.getState().revisions;
    const actorRevs = currentRevs
      .filter((r) => r.itemId === itemId && r.actorId === actorId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    return actorRevs[actorRevs.length - 1]?.id ?? null;
  };

  const touch = () => {
    changeCount.current += 1;
    setSaveStatus("dirty");
  };

  const buildPayload = (base: AnswerPayload[] = draftPayloads): AnswerPayload[] => {
    const out = [...base];
    if (writesText && writeText.trim()) {
      out.push({
        type: "text",
        name: primaryType,
        text: writeText,
        links: [],
        origin: draftSource && writeText === draftSource ? "model" : "human",
        ...(draftSource ? { initialDraft: draftSource } : {})
      });
    }
    if (primaryType === "qa" && qaQuestion.trim()) {
      out.push({
        type: "qa",
        id: createId(),
        question: qaQuestion.trim(),
        answer: qaUnanswerable ? "" : qaAnswer,
        unanswerable: qaUnanswerable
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
        await appendRevision(
          createAppendRevision({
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
          })
        );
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

  const applyCommand = (cmd: AnnotationCommand) => {
    setDraftPayloads((prev) => cmd.apply(prev));
    setUndoStack((prev) => [...prev, cmd]);
    touch();
  };

  const handleUndo = async () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    const reverted = last.invert(draftPayloads);
    setDraftPayloads(reverted);
    setUndoStack((prev) => prev.slice(0, -1));
    changeCount.current += 1;
    await save("undo", buildPayload(reverted), unsure ? ["unsure"] : []).catch(() => undefined);
  };

  const goTo = (index: number) => {
    if (unsent) return setWarningMsg(t("discuss:unsent"));
    if (saveStatus === "dirty" || saveStatus === "error") saveDraft();
    setItemIndex(index);
  };

  const toggleUnsure = () => {
    setUnsure((u) => !u);
    touch();
  };

  const handleWordClick = (wordIdx: number) => {
    if (!activeLabelId || !tokens[wordIdx]) return;
    if (anchorWordIdx === null) {
      setAnchorWordIdx(wordIdx);
      return;
    }
    markWords(anchorWordIdx, wordIdx);
  };

  const markWords = (from: number, to: number) => {
    if (!activeLabelId) return;
    const lo = Math.min(from, to);
    const hi = Math.max(from, to);
    const start = tokens[lo]!.start;
    const end = tokens[hi]!.end;
    const quote = extractQuote(itemText, start, end);
    applyCommand(
      addPayloadCommand({
        type: "span",
        id: createId(),
        label: activeLabelId,
        start,
        end,
        quote,
        origin: "human"
      })
    );
    setAnchorWordIdx(null);
  };

  const handlePickClass = (labelId: string) => {
    setActiveLabelId(labelId);
    if (!picksClass) return;
    setDraftPayloads((prev) => [
      ...prev.filter((p) => p.type !== "class"),
      { type: "class", label: labelId, origin: "human" }
    ]);
    touch();
  };

  const handleSubmit = async (skipped = false) => {
    if (!item || !project || submitting) return;
    if (unsent) return setWarningMsg(t("discuss:unsent"));
    // A skipped row has no answer, so its tags may stay empty.
    if (!skipped && missingTags(fields, tagValues).length > 0) return setWarningMsg(t("work:missingRequiredTag"));

    setSubmitting(true);
    try {
      const flags: RevisionFlag[] = [];
      if (unsure) flags.push("unsure");
      if (skipped) flags.push("skipped");

      await save("submit", buildPayload(), flags, skipped ? skipReason : null);
      setSkipOpen(false);
      setSkipReason("");
      setWarningMsg(null);
      if (itemIndex < items.length - 1) {
        setItemIndex((i) => i + 1);
      }
    } catch {
      setWarningMsg(t("work:saveError"));
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void handleSubmit(false);
      } else if (e.key.toLowerCase() === "r") {
        toggleUnsure();
      } else if (e.key.toLowerCase() === "s") {
        setSkipOpen(true);
      } else if (/^[1-9]$/.test(e.key)) {
        const lbl = labels[Number(e.key) - 1];
        if (lbl) handlePickClass(lbl.id);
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
      workspace,
      project,
      template: activeTemplate,
      members,
      labelSetVersions: labelSets,
      guidelineVersions: guidelines,
      items,
      assignments: [],
      revisions,
      decisions,
      sampleFieldRevisions,
      threads,
      importRecipes: recipes,
      quarantineRows
    });
    const blob = new Blob([raw], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${actorName.toLowerCase()}.sorot.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!project || !item) {
    return <Card>{t("work:emptyQueue")}</Card>;
  }

  const spans = draftPayloads.filter((p) => p.type === "span");
  const picked = spans.find((s) => s.id === selectedSpanIds.at(-1));
  const hidden = new Set(fields.filter((f) => f.filledBy !== "annotator" && !f.visibleToAnnotator).flatMap((f) => [f.id, f.name]));
  const others = new Set(labellerFields(fields).map((f) => f.name));
  const row = rows[itemIndex];
  const shownTags = row ? Object.entries(tagsOf(row)).filter(([k]) => !hidden.has(k) && !others.has(k)) : [];
  const missingNums = draftSource || itemText ? detectMissingNumbersAndNames(itemText, writeText) : [];
  const wordCount = writeText.trim() ? writeText.trim().split(/\s+/).length : 0;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "10px" }}>
        <div>
          <h1 style={{ fontSize: "24px" }}>{project.name}</h1>
          <div style={{ fontSize: "13px" }}>
            {t("work:progress", { index: itemIndex + 1, total: items.length })}
            {SAVE_LABEL[saveStatus] ? ` · ${t(SAVE_LABEL[saveStatus]!)}` : ""}
          </div>
        </div>
        <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
          <Button onClick={handleExportSorotJson}>{t("work:exportMine")}</Button>
          <RowNav index={itemIndex} total={items.length} lastSeen={lastSeen} disabled={submitting} onGo={goTo} />
        </div>
      </div>

      {project.blindMode && (
        <div style={{ fontSize: "13px", fontWeight: 600 }}>{t("work:blindNotice")}</div>
      )}
      {warningMsg && (
        <Card style={{ background: "var(--sorot-unsure)" }} role="alert">
          {warningMsg}
        </Card>
      )}

      <div className="sorot-two-columns">
        <Card>
          {(activeTemplate?.content.includes("image") ||
            primaryType === "box" ||
            primaryType === "polygon" ||
            typeof item?.content.image === "string") && (
            <div style={{ marginBottom: "14px" }}>
              <ImageCanvas
                src={
                  typeof item?.content.image === "string"
                    ? item.content.image
                    : "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='640' height='360'><rect width='100%' height='100%' fill='%23F3F4F2'/><rect x='40' y='40' width='220' height='140' fill='%23FFE94D' stroke='%2317201D' stroke-width='4'/><circle cx='460' cy='180' r='70' fill='%237FD0FF' stroke='%2317201D' stroke-width='4'/></svg>"
                }
                imageWidth={640}
                imageHeight={360}
                boxes={draftPayloads
                  .filter((p): p is Extract<AnswerPayload, { type: "bbox" }> => p.type === "bbox")
                  .map((b) => {
                    const lbl = labels.find((l) => l.id === b.label);
                    return {
                      id: b.id,
                      x: b.x,
                      y: b.y,
                      w: b.w,
                      h: b.h,
                      label: lbl?.name ?? b.label,
                      color: lbl?.color ?? "#FFE94D"
                    };
                  })}
                onChangeBoxes={(nextBoxes) => {
                  const nonBox = draftPayloads.filter((p) => p.type !== "bbox");
                  const mapped: AnswerPayload[] = nextBoxes.map((b) => ({
                    type: "bbox",
                    id: b.id,
                    label: labels.find((l) => l.name === b.label)?.id ?? activeLabelId,
                    x: b.x,
                    y: b.y,
                    w: b.w,
                    h: b.h
                  }));
                  setDraftPayloads([...nonBox, ...mapped]);
                  touch();
                }}
                zoomFitLabel="0"
                zoomInLabel="+"
                zoomOutLabel="-"
                deleteLabel={t("common:delete")}
              />
            </div>
          )}
          {writesText ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div>
                <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "4px" }}>
                  {t("work:originalLocked")}
                </div>
                <p style={{ fontSize: "18px", background: "var(--sorot-paper)", padding: "12px", borderRadius: "10px" }}>
                  {itemText}
                </p>
              </div>
              {draftSource && (
                <div style={{ border: "2px dashed var(--sorot-ink)", padding: "10px", borderRadius: "10px" }}>
                  <Badge>{t("work:draftLabel")}</Badge>
                  <p style={{ marginTop: "4px" }}>{draftSource}</p>
                </div>
              )}
              <textarea
                className="sorot-input"
                rows={5}
                value={writeText}
                placeholder={t("work:writeHere")}
                onChange={(e) => {
                  setWriteText(e.target.value);
                  touch();
                }}
              />
              <div style={{ fontSize: "13px", display: "flex", justifyContent: "space-between", flexWrap: "wrap" }}>
                <span>{t("work:wordCount", { count: wordCount })}</span>
                {activeTemplate?.answers[0]?.maxWords && (
                  <span>
                    {t("work:wordBounds", {
                      min: activeTemplate.answers[0].minWords ?? 0,
                      max: activeTemplate.answers[0].maxWords
                    })}
                  </span>
                )}
              </div>
              {missingNums.length > 0 && (
                <div style={{ fontSize: "12px", background: "var(--sorot-unsure)", padding: "6px 10px", borderRadius: "8px" }}>
                  {t("work:numberDriftWarning", { missing: missingNums.join(", ") })}
                </div>
              )}
              <div>
                <div style={{ fontSize: "12px", fontWeight: 600 }}>{t("work:diffPreview")}</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginTop: "4px" }}>
                  {wordDiff(itemText, writeText).map((d, i) => (
                    <span
                      key={i}
                      style={{
                        padding: "1px 4px",
                        borderRadius: "4px",
                        textDecoration: d.status === "removed" ? "line-through" : "none",
                        background:
                          d.status === "added"
                            ? "var(--sorot-label-1)"
                            : d.status === "removed"
                              ? "var(--sorot-label-2)"
                              : "transparent"
                      }}
                    >
                      {d.word}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <p style={{ fontSize: "13px", fontWeight: 600 }}>{t("work:selectWordsHint")}</p>
              <div style={{ fontSize: "20px", lineHeight: 1.9, display: "flex", flexWrap: "wrap", gap: "6px" }}>
                {tokens.map((tok, idx) => {
                  const covering = spans.filter((s) => s.start <= tok.start && s.end >= tok.end);
                  const lbl = covering[0] ? labels.find((l) => l.id === covering[0]!.label) : undefined;
                  const isAnchor = anchorWordIdx === idx;
                  return (
                    <button
                      key={`${tok.start}-${tok.end}`}
                      type="button"
                      onClick={() => handleWordClick(idx)}
                      onPointerDown={(e) => {
                        dragFrom.current = e.pointerType === "mouse" ? idx : null;
                      }}
                      onPointerUp={() => {
                        // Dragging across words marks them at once; a plain click still picks the first and last word.
                        if (dragFrom.current !== null && dragFrom.current !== idx) markWords(dragFrom.current, idx);
                        dragFrom.current = null;
                      }}
                      style={{
                        border: isAnchor ? "2px solid var(--sorot-ink)" : "1px solid transparent",
                        borderRadius: "6px",
                        padding: "2px 6px",
                        cursor: "pointer",
                        background: lbl?.color ?? (isAnchor ? "var(--sorot-active)" : "transparent"),
                        color: "var(--sorot-ink)",
                        fontSize: "20px"
                      }}
                    >
                      {tok.word}
                    </button>
                  );
                })}
              </div>

              {pairText && (
                <div style={{ padding: "10px", background: "var(--sorot-paper)", borderRadius: "10px" }}>
                  <div style={{ fontSize: "12px", fontWeight: 700 }}>{t("work:pairRight")}</div>
                  <p style={{ fontSize: "16px" }}>{pairText}</p>
                  <label style={{ fontSize: "13px", fontWeight: 600, display: "block", marginTop: "8px" }}>
                    {t("work:similarity")}
                    <input
                      type="range"
                      min={1}
                      max={5}
                      value={scaleVal}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setScaleVal(v);
                        setDraftPayloads((prev) => [
                          ...prev.filter((p) => p.type !== "scale"),
                          { type: "scale", name: "similarity", value: v }
                        ]);
                        touch();
                      }}
                    />{" "}
                    {scaleVal}
                  </label>
                </div>
              )}

              {primaryType === "qa" && (
                <div style={{ display: "flex", flexDirection: "column", gap: "8px", borderTop: "1px solid var(--sorot-border)", paddingTop: "10px" }}>
                  <input
                    className="sorot-input"
                    placeholder={t("work:question")}
                    value={qaQuestion}
                    onChange={(e) => {
                      setQaQuestion(e.target.value);
                      touch();
                    }}
                  />
                  <label style={{ fontSize: "13px", display: "flex", gap: "6px", alignItems: "center" }}>
                    <input
                      type="checkbox"
                      checked={qaUnanswerable}
                      onChange={(e) => {
                        setQaUnanswerable(e.target.checked);
                        if (e.target.checked) setQaAnswer("");
                        touch();
                      }}
                    />
                    {t("work:unanswerable")}
                  </label>
                  <input
                    className="sorot-input"
                    placeholder={t("work:answer")}
                    value={qaAnswer}
                    disabled={qaUnanswerable}
                    onChange={(e) => {
                      setQaAnswer(e.target.value);
                      touch();
                    }}
                  />
                </div>
              )}

              {spans.length > 0 && (
                <div style={{ borderTop: "1px solid var(--sorot-border)", paddingTop: "10px" }}>
                  <p className="sorot-muted" style={{ marginBottom: "6px" }}>{t("discuss:pickPart")}</p>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                    {spans.map((s) => (
                      <span
                        key={s.id}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: "4px",
                          padding: "3px 8px",
                          borderRadius: "8px",
                          border: selectedSpanIds.includes(s.id)
                            ? "2px solid var(--sorot-ink)"
                            : "1px solid var(--sorot-border)",
                          background: labels.find((l) => l.id === s.label)?.color ?? "var(--sorot-paper)",
                          fontSize: "13px"
                        }}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedSpanIds((prev) =>
                              prev.includes(s.id) ? prev.filter((x) => x !== s.id) : [...prev, s.id].slice(-2)
                            )
                          }
                          style={{ background: "none", border: "none", cursor: "pointer", fontWeight: 600 }}
                        >
                          {labels.find((l) => l.id === s.label)?.name ?? s.label}: {s.quote}
                        </button>
                        <button
                          type="button"
                          aria-label={t("common:delete")}
                          onClick={() => applyCommand(removeSpanCommand(s.id))}
                          style={{ background: "none", border: "none", cursor: "pointer", fontWeight: 700 }}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                  {hasRelation && selectedSpanIds.length === 2 && (
                    <div style={{ marginTop: "8px", display: "flex", gap: "6px", flexWrap: "wrap" }}>
                      {relOptions.map((opt) => {
                        const relName = typeof opt === "string" ? opt : opt.id;
                        return (
                          <Button
                            key={relName}
                            onClick={() =>
                              applyCommand(
                                addPayloadCommand({
                                  type: "relation",
                                  id: createId(),
                                  from: selectedSpanIds[0]!,
                                  to: selectedSpanIds[1]!,
                                  label: relName
                                })
                              )
                            }
                          >
                            {relName}
                          </Button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </Card>

        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <Card>
            <h2 style={{ fontSize: "16px", marginBottom: "8px" }}>{t("work:highlighters")}</h2>
            {primaryType === "tree" && (
              <div style={{ marginBottom: "8px" }}>
                <input
                  className="sorot-input"
                  placeholder={t("work:treeSearch")}
                  value={treeSearch}
                  onChange={(e) => setTreeSearch(e.target.value)}
                />
                <div style={{ fontSize: "12px", marginTop: "4px" }}>{t("work:treeStopHint")}</div>
              </div>
            )}
            <div style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
              {labels.map((lbl, idx) => {
                const active = activeLabelId === lbl.id;
                return (
                  <button
                    key={lbl.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => handlePickClass(lbl.id)}
                    style={{
                      padding: "8px 12px",
                      borderRadius: "10px",
                      border: active ? "3px solid var(--sorot-ink)" : "2px solid var(--sorot-ink)",
                      background: lbl.color,
                      fontWeight: 700,
                      cursor: "pointer",
                      transform: active ? "translateY(-2px)" : "none"
                    }}
                  >
                    {idx < 9 ? `${idx + 1}. ` : ""}
                    {lbl.name}
                  </button>
                );
              })}
            </div>

            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", marginTop: "14px" }}>
              <Button variant={unsure ? "primary" : "default"} onClick={toggleUnsure}>
                {t("work:unsure")}
              </Button>
              <Button onClick={() => setSkipOpen((v) => !v)}>{t("work:skipWithReason")}</Button>
              <Button onClick={() => void handleUndo()} disabled={undoStack.length === 0}>
                {t("work:undo")}
              </Button>
            </div>

            {skipOpen && (
              <div style={{ marginTop: "10px", display: "flex", flexDirection: "column", gap: "6px" }}>
                <input
                  className="sorot-input"
                  placeholder={t("work:skipReasonPlaceholder")}
                  value={skipReason}
                  onChange={(e) => setSkipReason(e.target.value)}
                />
                <Button onClick={() => void handleSubmit(true)}>{t("common:confirm")}</Button>
              </div>
            )}

            <div style={{ marginTop: "14px" }}>
              <Button
                variant="primary"
                style={{ width: "100%" }}
                disabled={submitting}
                onClick={() => void handleSubmit(false)}
              >
                {t("work:submitNext")}
              </Button>
            </div>
            <p style={{ fontSize: "12px", marginTop: "8px", opacity: 0.8 }}>{t("work:shortcuts")}</p>
          </Card>

          <Card>
            <h2 style={{ fontSize: "15px", marginBottom: "6px" }}>{t("work:aboutSample")}</h2>
            {shownTags.map(([k, v]) => (
              <div key={k} style={{ fontSize: "13px" }}>
                <strong>{k}</strong>: {String(v)}
              </div>
            ))}
            {labellerFields(fields).map((f) => (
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
          </Card>

          <RowThreads key={item.id} itemId={item.id} text={itemText} range={picked ? { start: picked.start, end: picked.end } : null} onUnsent={setUnsent} />

          <Card>
            <h2 style={{ fontSize: "15px", marginBottom: "6px" }}>{t("work:guideline")}</h2>
            <p style={{ fontSize: "13px", whiteSpace: "pre-wrap" }}>
              {activeGuideline?.markdown ?? ""}
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
