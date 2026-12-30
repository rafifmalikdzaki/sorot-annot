import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parquetReadObjects } from "hyparquet";
import { compressors } from "hyparquet-compressors";
import { createId, extractQuote } from "@sorot/core";
import { instantiateTemplate } from "@sorot/template";
import {
  buildConllBio,
  buildExport,
  buildExportZip,
  buildParquetBuffer,
  buildReportPdf,
  buildSpacyJsonl,
  type SorotBundle
} from "../src/index.js";

function makeBundle(): SorotBundle {
  const now = "2026-12-30T07:00:00.000Z";
  const wsId = createId();
  const projId = createId();
  const item1 = createId();
  const item2 = createId();
  const tricky = 'Halo 😀\t"kutip";baris\nbaru Malang';
  const qEmoji = extractQuote(tricky, 5, 6);
  const startMalang = Array.from(tricky).length - 6;
  const endMalang = Array.from(tricky).length;
  const qMalang = extractQuote(tricky, startMalang, endMalang);

  return {
    format_version: 1,
    position_unit: "unicode_code_point",
    exportedAt: now,
    workspace: { id: wsId, name: "Lab", createdAt: now },
    project: {
      id: projId,
      workspaceId: wsId,
      name: "Stage 3 Test",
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
        content: { text: tricky },
        hash: "h1",
        batch: "default",
        group: null,
        page: null,
        sourceRef: null,
        datasetTags: { fakultas: "FILKOM" },
        inAgreementSet: true,
        createdAt: now
      },
      {
        id: item2,
        projectId: projId,
        externalId: "2",
        content: { text: "Budi kuliah di UB" },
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
        actorId: "a1",
        parentId: null,
        kind: "submit",
        labelSetVersion: 1,
        guidelineVersion: 1,
        seconds: 10,
        payload: [
          { type: "span", id: "s1", label: "EMOJI", start: 5, end: 6, quote: qEmoji },
          { type: "span", id: "s2", label: "LOC", start: startMalang, end: endMalang, quote: qMalang }
        ],
        flags: [],
        submittedAt: now,
        createdAt: now
      },
      {
        id: createId(),
        projectId: projId,
        itemId: item2,
        actorId: "a1",
        parentId: null,
        kind: "submit",
        labelSetVersion: 1,
        guidelineVersion: 1,
        seconds: 8,
        payload: [
          // Partial word span ("Bud") -> widens to "Budi" in CoNLL
          { type: "span", id: "s3", label: "PER", start: 0, end: 3, quote: "Bud" },
          // Overlapping shorter span inside "Budi" -> dropped in CoNLL
          { type: "span", id: "s4", label: "NICK", start: 0, end: 2, quote: "Bu" }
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

describe("Stage 3 format exports", () => {
  it("builds CoNLL BIO reporting widened and dropped overlapping spans in losses", () => {
    const res = buildConllBio(makeBundle());
    expect(res.files[0]!.content).toContain("Budi\tB-PER");
    expect(res.losses.some((l) => l.kind === "widened_span" && l.count >= 1)).toBe(true);
    expect(res.losses.some((l) => l.kind === "dropped_overlap" && l.count >= 1)).toBe(true);
  });

  it("builds spaCy JSONL, streaming ZIP, and valid PDF 1.4 report", async () => {
    const bundle = makeBundle();
    const spacy = buildSpacyJsonl(bundle);
    const first = JSON.parse(spacy.files[0]!.content.trim().split("\n")[0]!) as {
      position_unit: string;
      spans: Array<{ label: string }>;
    };
    expect(first.position_unit).toBe("unicode_code_point");
    expect(first.spans.length).toBe(2);

    const zipBytes = await buildExportZip([...spacy.files]);
    expect(zipBytes[0]).toBe(0x50); // 'P'
    expect(zipBytes[1]).toBe(0x4b); // 'K'

    const pdfBytes = buildReportPdf("Sorot Report", ["Cohen kappa: 0.6875", "Items: 2"]);
    const pdfText = new TextDecoder().decode(pdfBytes);
    expect(pdfText.startsWith("%PDF-1.4")).toBe(true);
    expect(pdfText.trimEnd().endsWith("%%EOF")).toBe(true);
  });

  it("round-trips explicit-type Parquet via hyparquet-writer and hyparquet", async () => {
    const buf = buildParquetBuffer(makeBundle(), { hasImages: false });
    const rows = (await parquetReadObjects({
      file: {
        byteLength: buf.byteLength,
        slice: (s: number, e?: number) => buf.slice(s, e)
      },
      compressors
    })) as Array<{ label: string; quote: string }>;
    expect(rows.length).toBe(4);
    expect(rows.some((r) => r.label === "EMOJI" && r.quote === "😀")).toBe(true);
  });

  it("reads back CSV, TSV, JSON, and JSONL in Python and asserts text[start:end] == quote", () => {
    const bundle = makeBundle();
    const tmp = mkdtempSync(join(tmpdir(), "sorot-pycheck-"));
    try {
      const csvFile = join(tmp, "out.csv");
      const tsvFile = join(tmp, "out.tsv");
      const jsonFile = join(tmp, "out.json");
      const jsonlFile = join(tmp, "out.jsonl");

      writeFileSync(csvFile, buildExport(bundle, { format: "csv", scope: "annotations" }).files[0]!.content, "utf8");
      writeFileSync(tsvFile, buildExport(bundle, { format: "tsv", scope: "annotations" }).files[0]!.content, "utf8");
      writeFileSync(jsonFile, buildExport(bundle, { format: "json", scope: "annotations" }).files[0]!.content, "utf8");
      writeFileSync(jsonlFile, buildExport(bundle, { format: "jsonl", scope: "annotations" }).files[0]!.content, "utf8");

      const pyScript = `
import csv, json, sys
csv_p, tsv_p, json_p, jsonl_p = sys.argv[1:]
for path, delim in [(csv_p, ","), (tsv_p, "\\t")]:
    with open(path, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f, delimiter=delim))
        assert len(rows) >= 4
        for r in rows:
            if r["start"] != "":
                s, e = int(r["start"]), int(r["end"])
                assert r["text"][s:e] == r["quote"], (path, r["text"][s:e], r["quote"])
with open(json_p, encoding="utf-8") as f:
    data = json.load(f)
    for r in data["rows"]:
        if r["start"] != "":
            assert r["text"][int(r["start"]):int(r["end"])] == r["quote"]
with open(jsonl_p, encoding="utf-8") as f:
    for line in f:
        r = json.loads(line)
        if r["start"] != "":
            assert r["text"][int(r["start"]):int(r["end"])] == r["quote"]
print("PYTHON_READBACK_OK")
`;
      const out = execFileSync("python3", ["-c", pyScript, csvFile, tsvFile, jsonFile, jsonlFile], {
        encoding: "utf8"
      });
      expect(out.trim()).toBe("PYTHON_READBACK_OK");
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
