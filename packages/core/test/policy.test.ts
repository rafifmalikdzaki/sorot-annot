import { describe, expect, it } from "vitest";
import { can, type Actor, type PolicyResource } from "../src/policy.js";

const projectRes: PolicyResource = {
  kind: "item",
  projectId: "p1",
  annotatorIds: ["ann1"],
  blindMode: true,
  actorSubmitted: false
};

describe("policy can(actor, action, resource)", () => {
  it("enforces blind mode for annotators before and after submit", () => {
    const ann2: Actor = { id: "ann2", role: "annotator", projectIds: ["p1"] };

    // Before submit: cannot read others' labels OR comments
    expect(can(ann2, "annotation.read_others", projectRes).allowed).toBe(false);
    expect(can(ann2, "comment.read_others", projectRes).allowed).toBe(false);

    // After submit: comments open, others' labels stay hidden
    const afterSubmit: PolicyResource = { ...projectRes, actorSubmitted: true };
    expect(can(ann2, "comment.read_others", afterSubmit).allowed).toBe(true);
    expect(can(ann2, "annotation.read_others", afterSubmit).allowed).toBe(false);
  });

  it("forbids reviewer from deciding an item they annotated themselves", () => {
    const revSelf: Actor = { id: "ann1", role: "reviewer", projectIds: ["p1"] };
    const revOther: Actor = { id: "rev2", role: "reviewer", projectIds: ["p1"] };

    expect(can(revSelf, "decision.create", projectRes).allowed).toBe(false);
    expect(can(revOther, "decision.create", projectRes).allowed).toBe(true);
    // Reviewer cannot export
    expect(can(revOther, "project.export", { kind: "project", projectId: "p1" }).allowed).toBe(false);
  });

  it("restricts agents to suggesting and flagging only", () => {
    const agent: Actor = { id: "ag1", role: "agent", projectIds: ["p1"] };

    expect(can(agent, "agent.suggest", projectRes).allowed).toBe(true);
    expect(can(agent, "agent.flag", projectRes).allowed).toBe(true);
    expect(can(agent, "annotation.submit", projectRes).allowed).toBe(false);
    expect(can(agent, "annotation.read_others", projectRes).allowed).toBe(false);
    expect(can(agent, "decision.create", projectRes).allowed).toBe(false);
    expect(can(agent, "project.export", { kind: "project", projectId: "p1" }).allowed).toBe(false);
    expect(can(agent, "item.delete", projectRes).allowed).toBe(false);
  });

  it("enforces immutable activity logs and scoped log reading", () => {
    const admin: Actor = { id: "ad1", role: "admin", projectIds: ["p1"] };
    const org: Actor = { id: "org1", role: "organizer", projectIds: ["p1"] };
    const ann: Actor = { id: "ann1", role: "annotator", projectIds: ["p1"] };

    for (const actor of [admin, org, ann]) {
      expect(can(actor, "activity.update", { kind: "activity", projectId: "p1", ownerId: actor.id }).allowed).toBe(false);
      expect(can(actor, "activity.delete", { kind: "activity", projectId: "p1", ownerId: actor.id }).allowed).toBe(false);
    }

    expect(can(admin, "activity.read", { kind: "activity", projectId: "p2", ownerId: "someone" }).allowed).toBe(true);
    expect(can(org, "activity.read", { kind: "activity", projectId: "p1", ownerId: "someone" }).allowed).toBe(true);
    expect(can(org, "activity.read", { kind: "activity", projectId: "p2", ownerId: "someone" }).allowed).toBe(false);
    expect(can(ann, "activity.read", { kind: "activity", projectId: "p1", ownerId: "ann1" }).allowed).toBe(true);
    expect(can(ann, "activity.read", { kind: "activity", projectId: "p1", ownerId: "ann2" }).allowed).toBe(false);
  });
});
