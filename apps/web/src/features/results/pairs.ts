import { useMemo } from "react";
import { busiestPair, sameAnswer, type AnnotationRevision } from "@sorot/core";
import type { FormulaRow } from "@sorot/metrics";
import { agreementSet } from "@sorot/quality";
import { useAppStore } from "../../app/store";
import { useLabels, useRows, useTags } from "../overview/hooks";

/** Names the formula screen uses for itself; a tag with the same name gets `tag_` in front. */
export const PAIR_COLUMNS = ["differs", "seconds", "A", "B", "guideline", "part"] as const;

export interface PairedRow {
  itemId: string;
  A: string;
  B: string;
  gVer: number;
  columns: FormulaRow;
}

const labelOf = (rev: AnnotationRevision) => rev.payload.find((p) => p.type === "class" || p.type === "span")?.label ?? "__empty__";

/** Rows of the fixed agreement set answered by the two people who share the most of them. */
export function usePairedRows(): { fixed: Set<string>; pairs: PairedRow[]; tagColumns: string[] } {
  const { projects, activeProjectId, items } = useAppStore();
  const projectId = projects.find((p) => p.id === activeProjectId)?.id;
  const rows = useRows();
  const labels = useLabels();
  const tagsOf = useTags();
  const fixed = useMemo(() => {
    const ids = items.filter((i) => i.inAgreementSet).map((i) => i.id);
    return projectId ? agreementSet(ids, { size: Math.max(ids.length, 1), project: projectId }) : new Set<string>();
  }, [items, projectId]);
  return useMemo(() => {
    const answered = rows.filter((r) => fixed.has(r.item.id));
    const pair = busiestPair(answered.map((r) => r.submitted.map((s) => s.actorId)));
    const pairs: PairedRow[] = [];
    const tagColumns = new Set<string>();
    for (const row of pair ? answered : []) {
      const a = row.submitted.find((r) => r.actorId === pair![0]);
      const b = row.submitted.find((r) => r.actorId === pair![1]);
      if (!a || !b) continue;
      const [A, B] = [labelOf(a), labelOf(b)];
      const gVer = Math.max(a.guidelineVersion, b.guidelineVersion);
      const tags = Object.entries(tagsOf(row)).map(([name, value]) => {
        const clean = name.replace(/[[\]]/g, "").trim();
        const key = (PAIR_COLUMNS as readonly string[]).includes(clean) ? `tag_${clean}` : clean;
        tagColumns.add(key);
        return [key, typeof value === "number" ? value : String(value)] as const;
      });
      const name = (id: string) => (id === "__empty__" ? "" : labels.name(id));
      pairs.push({
        itemId: row.item.id,
        A,
        B,
        gVer,
        columns: { ...Object.fromEntries(tags), differs: sameAnswer(a.payload, b.payload) ? 0 : 1, seconds: (a.seconds + b.seconds) / 2, A: name(A) || "-", B: name(B) || "-", guideline: `v${gVer}`, part: row.split }
      });
    }
    return { fixed, pairs, tagColumns: [...tagColumns].sort() };
  }, [rows, fixed, labels, tagsOf]);
}
