import { describe, expect, it } from "vitest";
import {
  BUILTIN_TEMPLATE_IDS,
  instantiateTemplate,
  validateAnswerAgainstTemplate,
  validateTemplate
} from "../src/index.js";

describe("packages/template", () => {
  it("provides all 23 built-in templates valid in both id and en", () => {
    expect(BUILTIN_TEMPLATE_IDS).toHaveLength(23);
    for (const id of BUILTIN_TEMPLATE_IDS) {
      for (const locale of ["id", "en"] as const) {
        const tpl = instantiateTemplate(id, locale);
        const res = validateTemplate(tpl);
        expect(res.ok, `Template ${id} (${locale}) errors: ${JSON.stringify(res.errors)}`).toBe(true);
      }
    }
  });

  it("rejects unknown keys and provides path and fix hint", () => {
    const tpl = {
      ...instantiateTemplate("sentiment", "id"),
      extraUnknownKey: true
    };
    const res = validateTemplate(tpl);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.code === "unknown_key" || e.path.includes("extraUnknownKey"))).toBe(true);
    expect(res.errors[0]?.fix.length).toBeGreaterThan(0);
  });

  it("rejects HTML, CSS, scripts, and auto-loaded URLs", () => {
    const tpl = {
      ...instantiateTemplate("sentiment", "id"),
      guideline: "Baca teks lalu <script>alert(1)</script>"
    };
    const res = validateTemplate(tpl);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.code === "unsafe_content")).toBe(true);
  });

  it("enforces content-answer compatibility (box requires image, relation.from requires highlight)", () => {
    const badBox = {
      ...instantiateTemplate("sentiment", "id"),
      answers: [{ id: "b", name: "Kotak", type: "box" as const, options: ["mobil"] }]
    };
    const boxRes = validateTemplate(badBox);
    expect(boxRes.ok).toBe(false);
    expect(boxRes.errors.some((e) => e.code === "missing_content")).toBe(true);

    const badRel = {
      ...instantiateTemplate("sentiment", "id"),
      answers: [
        { id: "c", name: "Sentimen", type: "choice" as const, options: ["pos", "neg"] },
        { id: "r", name: "Relasi", type: "relation" as const, from: "c", options: ["terkait"] }
      ]
    };
    const relRes = validateTemplate(badRel);
    expect(relRes.ok).toBe(false);
    expect(relRes.errors.some((e) => e.code === "invalid_relation_from")).toBe(true);
  });

  it("enforces tree max depth of 6 levels", () => {
    const deep = {
      ...instantiateTemplate("label_tree", "id"),
      answers: [
        {
          id: "t",
          name: "Pohon",
          type: "tree" as const,
          options: [
            {
              id: "l1",
              name: "L1",
              children: [
                {
                  id: "l2",
                  name: "L2",
                  children: [
                    {
                      id: "l3",
                      name: "L3",
                      children: [
                        {
                          id: "l4",
                          name: "L4",
                          children: [
                            {
                              id: "l5",
                              name: "L5",
                              children: [
                                {
                                  id: "l6",
                                  name: "L6",
                                  children: [{ id: "l7", name: "L7" }]
                                }
                              ]
                            }
                          ]
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    };
    const res = validateTemplate(deep);
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.code === "tree_too_deep")).toBe(true);
  });

  it("validates answer payloads against a template", () => {
    const sentiment = instantiateTemplate("sentiment", "id");
    expect(
      validateAnswerAgainstTemplate(sentiment, [{ type: "class", label: "positif" }]).ok
    ).toBe(true);
    expect(
      validateAnswerAgainstTemplate(sentiment, [{ type: "class", label: "tidak_ada" }]).ok
    ).toBe(false);
    expect(
      validateAnswerAgainstTemplate(sentiment, [
        { type: "bbox", id: "b1", label: "car", x: 0, y: 0, w: 10, h: 10 }
      ]).ok
    ).toBe(false);
  });
});
