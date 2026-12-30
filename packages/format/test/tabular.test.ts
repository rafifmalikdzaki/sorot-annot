import { describe, expect, it } from "vitest";
import { createId } from "@sorot/core";
import { instantiateTemplate } from "@sorot/template";
import { buildExport, type SorotBundle } from "../src/index.js";

function makeSampleBundle(): SorotBundle {
  const now = "2026-12-30T07:00:00.000Z";
  const wsId = createId();
  const projId = createId();
  const item1 = createId();
  const item2 = createId();

  return {
    format_version: 1,
    position_unit: "unicode_code_point",
    exportedAt: now,
    workspace: { id: wsId, name: "Lab", createdAt: now },
    project: {
      id: projId,
      workspaceId: wsId,
      name: "Demo",
      description: "",
      locale: "id",
      blindMode: true,
      annotatorsPerItem: 2,
      activeLabelSetVersion: 1,
      activeGuidelineVersion: 1,
      templateVersion: 1,
      createdAt: now,
      archivedAt: null
    },
    template: instantiateTemplate("highlight", "id"),
    members: [],
    labelSetVersions: [],
    guidelineVersions: [],
    items: [
      {
        id: item1,
        projectId: projId,
        externalId: "1",
        content: { text: '=SUM(A1)\t"quoted";line1\nline2' },
        hash: "h1",
        batch: "default",
        group: null,
        page: null,
        sourceRef: null,
        datasetTags: { fakultas: "FILKOM", topik: ["nlp", "cv"] },
        inAgreementSet: true,
        createdAt: now
      },
      {
        id: item2,
        projectId: projId,
        externalId: "2",
        content: { text: "Item tanpa sorotan" },
        hash: "h2",
        batch: "default",
        group: null,
        page: null,
        sourceRef: null,
        datasetTags: { fakultas: "FMIPA" },
        inAgreementSet: true,
        createdAt: now
      }
    ],
    assignments: [],
    revisions: [
      {
        id: createId(),
        projectId: projId,
        itemId: item1,
        actorId: "budi@ub.ac.id",
        parentId: null,
        kind: "submit",
        labelSetVersion: 1,
        guidelineVersion: 1,
        seconds: 12,
        payload: [
          { type: "span", id: "s1", label: "ORG", start: 0, end: 8, quote: "=SUM(A1)" }
        ],
        flags: [],
        submittedAt: now,
        createdAt: now
      }
    ],
    decisions: [],
    sampleFieldRevisions: [],
    threads: [],
    importRecipes: [],
    quarantineRows: []
  };
}

describe("tabular export build()", () => {
  it("neutralizes =+-@ only in csv_excel, preserves empty-span items, anonymizes by default, and exports tag_ columns", () => {
    const bundle = makeSampleBundle();

    const csv = buildExport(bundle, { format: "csv", scope: "annotations" });
    expect(csv.stats.neutralizedCells).toBe(0);
    const csvText = csv.files[0]!.content;
    expect(csvText).toContain("A1");
    expect(csvText).not.toContain("budi@ub.ac.id");
    expect(csvText).toContain("tag_fakultas");
    expect(csvText).toContain("nlp|cv");
    expect(csvText).toContain("Item tanpa sorotan");
    expect(csvText).toContain("\r\n");

    const excel = buildExport(bundle, { format: "csv_excel", scope: "annotations" });
    expect(excel.stats.neutralizedCells).toBeGreaterThanOrEqual(2);
    expect(excel.files[0]!.content.startsWith("\uFEFF")).toBe(true);
    expect(excel.files[0]!.content).toContain("'=SUM(A1)");
  });

  it("includes format_version and position_unit in JSON export", () => {
    const bundle = makeSampleBundle();
    const jsonRes = buildExport(bundle, { format: "json", scope: "annotations" });
    const parsed = JSON.parse(jsonRes.files[0]!.content) as Record<string, unknown>;
    expect(parsed.format_version).toBe(1);
    expect(parsed.position_unit).toBe("unicode_code_point");
  });
});
