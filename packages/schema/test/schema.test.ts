import { describe, expect, it } from "vitest";
import { applySchema, detectSchemaDrift, inferSchema } from "../src/index.js";

describe("packages/schema inferSchema & applySchema", () => {
  it("is 100% deterministic for the same input", () => {
    const rows = [
      { id: "1", text: "Wifi kampus sangat lambat hari ini", label: "negatif" },
      { id: "2", text: "Pelayanan akademik cepat dan ramah", label: "positif" }
    ];
    expect(inferSchema(rows)).toEqual(inferSchema(rows));
  });

  it("handles empty files gracefully", () => {
    const res = inferSchema([]);
    expect(res.columns).toHaveLength(0);
    expect(res.questions.some((q) => q.code === "empty_file")).toBe(true);
  });

  it("defaults PII columns (email, phone, NIM, nama, alamat) to do_not_import", () => {
    const rows = [
      {
        nim: "215150200111001",
        nama: "Budi Santoso",
        email: "budi@ub.ac.id",
        no_hp: "081234567890",
        alamat: "Jl. Veteran Malang",
        komentar: "Kantin bersih dan nyaman"
      }
    ];
    const res = inferSchema(rows);
    const byCol = new Map(res.columns.map((c) => [c.column, c]));
    expect(byCol.get("nim")?.role).toBe("do_not_import");
    expect(byCol.get("nama")?.role).toBe("do_not_import");
    expect(byCol.get("email")?.role).toBe("do_not_import");
    expect(byCol.get("no_hp")?.role).toBe("do_not_import");
    expect(byCol.get("alamat")?.role).toBe("do_not_import");
    expect(byCol.get("komentar")?.role).toBe("main_text");
  });

  it("keeps leading-zero numbers as text, detects decimal commas, and flags 03/04 date ambiguity", () => {
    const rows = [
      { kode: "00123", skor: "3,14", tanggal: "03/04/2026", teks: "Contoh satu" },
      { kode: "00456", skor: "2,75", tanggal: "05/06/2026", teks: "Contoh dua" }
    ];
    const res = inferSchema(rows);
    const byCol = new Map(res.columns.map((c) => [c.column, c]));
    expect(byCol.get("kode")?.dataType).toBe("text");
    expect(byCol.get("skor")?.dataType).toBe("number");
    expect(byCol.get("tanggal")?.dataType).toBe("date");
    expect(res.questions.some((q) => q.code === "ambiguous_date_order")).toBe(true);
  });

  it("detects case-only label differences, two rater columns, UTF-16 span offsets, and ambiguous box formats", () => {
    const rows = [
      {
        text: "😀Halo dunia",
        label: "Positif",
        annotator_1: "pos",
        annotator_2: "neg",
        start: 2,
        end: 6,
        quote: "Halo",
        bbox: "[10, 20, 40, 50]",
        width: 100,
        height: 100
      },
      {
        text: "😀Halo lagi",
        label: "positif",
        annotator_1: "pos",
        annotator_2: "pos",
        start: 2,
        end: 6,
        quote: "Halo",
        bbox: "[15, 25, 45, 55]",
        width: 100,
        height: 100
      }
    ];
    const res = inferSchema(rows);
    expect(res.questions.some((q) => q.code === "label_case_variants")).toBe(true);
    expect(res.layout).toBe("one_col_per_rater");
    expect(res.spanOffsetMode).toBe("utf16");
    expect(res.questions.some((q) => q.code === "ambiguous_box_format")).toBe(true);
  });

  it("quarantines duplicate IDs and flags >5% failure threshold, and detects recipe drift on second file", () => {
    const rows = [
      { id: "1", text: "Pertama" },
      { id: "1", text: "Duplikat ID" },
      { id: "2", text: "" }
    ];
    const inferred = inferSchema(rows);
    const applied = applySchema(rows, {
      projectId: "01ARZ3NDEKTSV4RRFFQ69G5FA0",
      inferred
    });

    expect(applied.items).toHaveLength(1);
    expect(applied.quarantineRows).toHaveLength(2);
    expect(applied.requiresConfirmation).toBe(true);

    const drift = detectSchemaDrift(applied.recipe, [
      { id: "3", text: "Baru", extra_col: "abc" }
    ]);
    expect(drift.addedColumns).toEqual(["extra_col"]);
    expect(drift.missingColumns).toEqual([]);
  });

  it("rejects changing the main content column after annotations already exist", () => {
    const rows = [{ id: "1", a: "Teks A", b: "Teks B" }];
    const inferred = inferSchema(rows);
    expect(() =>
      applySchema(rows, {
        projectId: "01ARZ3NDEKTSV4RRFFQ69G5FA0",
        inferred,
        hasExistingAnnotations: true,
        previousContentColumn: "b"
      })
    ).toThrow(/new project/i);
  });
});
