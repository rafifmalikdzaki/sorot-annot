import { describe, expect, it } from "vitest";
import { createRegistry } from "../src/registries.js";

describe("typed registries", () => {
  it("registers, retrieves, lists, and rejects duplicates by default", () => {
    const reg = createRegistry<{ id: string; label: string }>("test");
    reg.register({ id: "span", label: "Span" });
    expect(reg.get("span")?.label).toBe("Span");
    expect(reg.list()).toHaveLength(1);
    expect(() => reg.register({ id: "span", label: "Dup" })).toThrow();
  });
});
