import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { answerTags, itemTags, type AnnotationRevision, type Decision, type Item, type SampleField, type SampleFieldRevision, type TagValue } from "@sorot/core";
import { useAppStore } from "../../app/store";
import { buildActivity, buildRows, type Activity, type Row } from "./rows";

let known: { items: Item[]; revisions: AnnotationRevision[]; decisions: Decision[]; perItem: number; rows: Row[]; activity: Activity[] | null } | null = null;

function rowsFor(items: Item[], revisions: AnnotationRevision[], decisions: Decision[], perItem: number) {
  if (!known || known.items !== items || known.revisions !== revisions || known.decisions !== decisions || known.perItem !== perItem) {
    known = { items, revisions, decisions, perItem, rows: buildRows(items, revisions, decisions, perItem), activity: null };
  }
  return known;
}

/** Every row of the active project with its status. Worked out once, however many screens ask. */
export function useRows(): Row[] {
  const { items, revisions, decisions, projects, activeProjectId } = useAppStore();
  return rowsFor(items, revisions, decisions, projects.find((p) => p.id === activeProjectId)?.annotatorsPerItem ?? 2).rows;
}

export function useActivity(): Activity[] {
  const rows = useRows();
  const revisions = useAppStore((s) => s.revisions);
  return useMemo(() => {
    if (known?.rows !== rows) return buildActivity(rows, revisions);
    return (known.activity ??= buildActivity(rows, revisions));
  }, [rows, revisions]);
}

/** Label names and colors by the id stored in answers. */
export function useLabels(): { name: (id: string) => string; color: (id: string) => string } {
  const labelSets = useAppStore((s) => s.labelSets);
  return useMemo(() => {
    const labels = new Map((labelSets[labelSets.length - 1]?.labels ?? []).flatMap((l) => [[l.name, l] as const, [l.id, l] as const]));
    return { name: (id) => labels.get(id)?.name ?? id, color: (id) => labels.get(id)?.color ?? "var(--sorot-active)" };
  }, [labelSets]);
}

/** Tags from answers: the approved one, or else only the values everyone who answered agrees on. */
function agreedTags(row: Row, fields: readonly SampleField[]): Record<string, TagValue> {
  if (row.decisions.some((d) => d.action !== "request_revision" && d.payload)) return answerTags(row.answer, fields);
  const [first = {}, ...rest] = row.submitted.map((r) => answerTags(r.payload, fields));
  return Object.fromEntries(Object.entries(first).filter(([name, value]) => rest.every((tags) => tags[name] === value)));
}

/** All tags of a row by name: from the data, set by organizers and, unless `answers` is false, from its answers. */
export function useTags(answers = true): (row: Row) => Record<string, TagValue> {
  const { labelSets, sampleFieldRevisions } = useAppStore();
  return useMemo(() => {
    const fields = labelSets.at(-1)?.sampleFields ?? [];
    const byItem = new Map<string, SampleFieldRevision[]>();
    for (const r of sampleFieldRevisions) {
      const list = byItem.get(r.itemId);
      if (list) list.push(r);
      else byItem.set(r.itemId, [r]);
    }
    return (row) => ({ ...itemTags(row.item, fields, byItem.get(row.item.id) ?? []), ...(answers ? agreedTags(row, fields) : {}) });
  }, [labelSets, sampleFieldRevisions, answers]);
}

/** Names for display. In a blind project a reviewer sees numbers instead, so names cannot sway a decision. */
export function useNames(): (actorId: string) => string {
  const { t } = useTranslation();
  const { people, members, actorId, actorName, revisions, role, projects, activeProjectId } = useAppStore();
  const blind = role !== "admin" && role !== "organizer" && projects.find((p) => p.id === activeProjectId)?.blindMode !== false;
  const names = useMemo(() => {
    const map = new Map<string, string>();
    // What a labeller can see of others grows as they submit, so numbers would shift; they just see "another person".
    if (role === "annotator" && blind) map.clear();
    else if (blind) [...new Set(revisions.map((r) => r.actorId))].sort().forEach((id, i) => map.set(id, t("overview:personNumber", { number: i + 1 })));
    else {
      for (const m of members) {
        const name = m.displayName || (m as { name?: string }).name;
        if (name) map.set(m.userId ?? m.id, name);
      }
      for (const p of people) map.set(p.id, p.name);
    }
    map.set(actorId, actorName);
    return map;
  }, [blind, role, people, members, actorId, actorName, revisions, t]);
  return useCallback((id: string) => names.get(id) ?? (blind || id.startsWith("usr_") ? t("overview:otherPerson") : id.replace(/^local-/, "").replaceAll("-", " ")), [names, blind, t]);
}

/** Brings in other people's new answers while the screen is open and visible. */
export function useLiveRefresh(everyMs = 15_000) {
  const refresh = useAppStore((s) => s.refreshActivity);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, everyMs);
    return () => clearInterval(timer);
  }, [refresh, everyMs]);
}
