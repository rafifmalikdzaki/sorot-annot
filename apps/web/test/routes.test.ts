import { describe, expect, it } from "vitest";
import { addressOf, mayOpen, projectMenu, readAddress, startRoute, type RouteKey } from "../src/app/routes.js";

const id = "01ARZ3NDEKTSV4RRFFQ69G5FAV";

describe("addresses", () => {
  it("reads back every address it writes", () => {
    const pages: RouteKey[] = ["projects", "new-project", "settings", "learn", "tour", "practice", "account"];
    for (const route of pages) expect(readAddress(addressOf(route, id))).toEqual({ route, projectId: null });
    const sections: RouteKey[] = ["home", "data", "work", "review", "results", "team", "setup"];
    for (const route of sections) expect(readAddress(addressOf(route, id))).toEqual({ route, projectId: id });
  });

  it("opens a project's overview when no section is named", () => {
    expect(readAddress(`#/projects/${id}`)).toEqual({ route: "home", projectId: id });
    expect(addressOf("work", null)).toBe("#/projects");
  });

  it("ignores anything else, including one-time links", () => {
    for (const hash of ["", "#", "#token=abc", "#/nope", `#/projects/${id}/nope`, `#/projects/${id}/label/x`, "#/projects/%E0%A4%A/label"]) {
      expect(readAddress(hash), hash).toBeNull();
    }
  });
});

describe("who sees what", () => {
  it("follows the role inside a project", () => {
    expect(projectMenu({ role: "reviewer", verifying: true, online: true })).toEqual(["home", "work", "review", "results"]);
    expect(projectMenu({ role: "reviewer", verifying: false, online: true })).toEqual(["home", "review", "results"]);
    expect(projectMenu({ role: "organizer", verifying: false, online: false })).not.toContain("team");
    expect(mayOpen("setup", { role: "reviewer", verifying: true, online: true })).toBe(false);
    expect(mayOpen("new-project", { role: "annotator", verifying: false, online: true })).toBe(false);
  });

  it("starts managers on the overview and others on their work", () => {
    expect(startRoute({ role: "admin", verifying: true, online: true })).toBe("home");
    expect(startRoute({ role: "reviewer", verifying: true, online: true })).toBe("work");
    expect(startRoute({ role: "reviewer", verifying: false, online: true })).toBe("review");
    expect(startRoute({ role: "annotator", verifying: false, online: true })).toBe("work");
  });
});
