import { describe, expect, it } from "vitest";
import { createId, type AnnotationRevision, type Decision, type Item } from "@sorot/core";
import { buildActivity, buildRows, countLabels, textOf } from "../src/features/overview/rows";

const projectId = createId();
const item = (text: string): Item => ({
  id: createId(), projectId, externalId: null, content: { text }, hash: "h", batch: "default", group: null, page: null,
  sourceRef: null, datasetTags: {}, inAgreementSet: true, createdAt: "2026-01-01T00:00:00.000Z"
});
let minute = 0;
const next = () => new Date(Date.UTC(2026, 0, 2, 0, (minute += 1))).toISOString();
const answer = (it: Item, actorId: string, label: string, more: Partial<AnnotationRevision> = {}): AnnotationRevision => {
  const at = next();
  return {
    id: createId(), projectId, itemId: it.id, actorId, parentId: null, kind: "submit", labelSetVersion: 1, guidelineVersion: 1, seconds: 5,
    payload: [{ type: "class", name: "sentiment", label, origin: "human" }] as AnnotationRevision["payload"], flags: [], submittedAt: at, createdAt: at, ...more
  };
};
const decide = (it: Item, action: Decision["action"], payload?: Decision["payload"]): Decision => ({
  id: createId(), projectId, itemId: it.id, reviewerId: "rini", segment: null, labelId: null, action, reason: action, createdAt: next(),
  ...(payload ? { payload } : {})
});

describe("project overview", () => {
  const [open, partial, same, differ, unsure, decided, draft] = ["a", "b", "c", "d", "e", "f", "g"].map(item) as [Item, Item, Item, Item, Item, Item, Item];
  const items = [open, partial, same, differ, unsure, decided, draft];
  const revisions = [
    answer(partial, "ani", "pos"),
    answer(same, "ani", "pos"), answer(same, "budi", "pos"),
    answer(differ, "ani", "pos"), answer(differ, "budi", "neg"),
    answer(unsure, "ani", "pos", { flags: ["unsure"] }),
    answer(decided, "ani", "pos"), answer(decided, "budi", "neg"),
    answer(draft, "ani", "pos", { kind: "draft", submittedAt: null })
  ];
  const decisions = [decide(decided, "approve", revisions[7]!.payload)];
  const rows = buildRows(items, revisions, decisions, 2);

  it("says what each row is waiting for", () => {
    expect(rows.map((r) => r.state)).toEqual(["open", "partial", "done", "decision", "decision", "done", "open"]);
    expect(buildRows([partial], revisions, [], 1)[0]!.state).toBe("done");
    expect(buildRows([same], revisions, [], 3)[0]!.state).toBe("partial");
  });

  it("uses the approved answer once there is one, and counts a label once per row", () => {
    expect(rows[5]!.labels).toEqual(["neg"]);
    expect(rows[3]!.labels.sort()).toEqual(["neg", "pos"]);
    expect(countLabels(rows)).toEqual([{ label: "pos", n: 4 }, { label: "neg", n: 2 }]);
  });

  it("lists answers and decisions newest first, without drafts", () => {
    const again = answer(partial, "ani", "neg");
    const all = [...revisions, again];
    const activity = buildActivity(buildRows(items, all, decisions, 2), all);
    expect(activity).toHaveLength(10);
    expect(activity[0]).toMatchObject({ id: again.id, kind: "changed" });
    expect(activity[1]).toMatchObject({ kind: "approve", note: "" });
    expect(activity.filter((e) => e.kind === "flagged")).toHaveLength(1);
  });

  it("shows something readable for items without text", () => {
    expect(textOf({ ...open, content: { image: "data:image/png;base64,AA", question: "Ada apa?" } })).toBe("Ada apa?");
  });
});
