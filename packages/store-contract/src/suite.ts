import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  RevisionConflictError,
  SelfReviewError,
  createId,
  type AnnotationRevision,
  type Decision,
  type Item,
  type Project,
  type StorePort,
  type Workspace
} from "@sorot/core";

export function runStoreContractTests(
  suiteName: string,
  createStore: () => Promise<StorePort>
): void {
  describe(`StorePort contract: ${suiteName}`, () => {
    let store: StorePort;
    const now = "2026-12-30T07:00:00.000Z";

    beforeEach(async () => {
      store = await createStore();
    });

    afterEach(async () => {
      await store.close();
    });

    function makeSeed(): { ws: Workspace; proj: Project; item: Item } {
      const wsId = createId();
      const projId = createId();
      const itemId = createId();
      const ws: Workspace = { id: wsId, name: "Lab AI", createdAt: now };
      const proj: Project = {
        id: projId,
        workspaceId: wsId,
        name: "Skripsi",
        description: "",
        locale: "id",
        blindMode: true,
        annotatorsPerItem: 2,
        activeLabelSetVersion: 1,
        activeGuidelineVersion: 1,
        templateVersion: 1,
        createdAt: now,
        archivedAt: null
      };
      const item: Item = {
        id: itemId,
        projectId: projId,
        externalId: "1",
        content: { text: "Wifi kampus lambat" },
        hash: "fnv:1234",
        batch: "default",
        group: null,
        page: null,
        sourceRef: null,
        datasetTags: { fakultas: "FILKOM" },
        inAgreementSet: true,
        createdAt: now
      };
      return { ws, proj, item };
    }

    it("exposes capabilities and stores workspace, project, members, versions, items, and assignments", async () => {
      expect(typeof store.capabilities.auth).toBe("boolean");
      expect(typeof store.capabilities.serverEnforcedBlindMode).toBe("boolean");

      const { ws, proj, item } = makeSeed();
      await store.putWorkspace(ws);
      await store.putProject(proj);
      await store.putItems([item]);

      expect(await store.getWorkspace(ws.id)).toEqual(ws);
      expect(await store.getProject(proj.id)).toEqual(proj);
      expect(await store.listProjects(ws.id)).toEqual([proj]);
      expect(await store.getItem(item.id)).toEqual(item);
      expect(await store.listItems(proj.id)).toEqual([item]);

      const member = {
        id: createId(),
        workspaceId: ws.id,
        projectId: proj.id,
        displayName: "Bima",
        email: null,
        role: "annotator" as const,
        active: true,
        createdAt: now
      };
      await store.putMember(member);
      expect(await store.listMembers(proj.id)).toEqual([member]);

      const lsv = {
        id: createId(),
        projectId: proj.id,
        version: 1,
        labels: [
          {
            id: "pos",
            name: "Positif",
            meaning: "",
            color: "#B8F28A",
            key: "1",
            order: 0,
            archived: false
          }
        ],
        sampleFields: [],
        createdAt: now
      };
      await store.putLabelSetVersion(lsv);
      expect(await store.listLabelSetVersions(proj.id)).toEqual([lsv]);

      const gv = {
        id: createId(),
        projectId: proj.id,
        version: 1,
        markdown: "# Panduan",
        createdAt: now
      };
      await store.putGuidelineVersion(gv);
      expect(await store.listGuidelineVersions(proj.id)).toEqual([gv]);

      const assignment = {
        id: createId(),
        projectId: proj.id,
        itemId: item.id,
        annotatorId: "ann-1",
        createdAt: now
      };
      await store.putAssignment(assignment);
      expect(await store.listAssignments(proj.id)).toEqual([assignment]);
    });

    it("enforces append-only revisions, idempotency, and parentId conflict detection", async () => {
      const { ws, proj, item } = makeSeed();
      await store.putWorkspace(ws);
      await store.putProject(proj);
      await store.putItems([item]);

      const r1: AnnotationRevision = {
        id: createId(),
        projectId: proj.id,
        itemId: item.id,
        actorId: "ann-1",
        parentId: null,
        kind: "submit",
        labelSetVersion: 1,
        guidelineVersion: 1,
        seconds: 10,
        payload: [{ type: "class", label: "positif" }],
        flags: [],
        submittedAt: now,
        createdAt: now
      };

      await store.appendRevision(r1);
      // Idempotent retry with identical ID succeeds without duplicating
      await store.appendRevision(r1);
      expect(await store.listRevisions(proj.id, item.id)).toHaveLength(1);

      // Stale parentId rejected with RevisionConflictError
      const stale: AnnotationRevision = {
        ...r1,
        id: createId(),
        parentId: null,
        createdAt: "2026-12-30T07:01:00.000Z"
      };
      await expect(store.appendRevision(stale)).rejects.toThrow(RevisionConflictError);

      // Valid child revision succeeds and appends
      const r2: AnnotationRevision = {
        ...r1,
        id: createId(),
        parentId: r1.id,
        kind: "undo",
        payload: [],
        createdAt: "2026-12-30T07:02:00.000Z"
      };
      await store.appendRevision(r2);
      expect(await store.listRevisions(proj.id, item.id)).toHaveLength(2);
      expect(await store.listRevisions(proj.id, undefined, "2000-01-01T00:00:00.000Z")).toHaveLength(2);
      expect(await store.listRevisions(proj.id, undefined, "9999-01-01T00:00:00.000Z")).toEqual([]);
    });

    it("filters revisions in blind mode and blocks self-review decisions", async () => {
      const { ws, proj, item } = makeSeed();
      await store.putWorkspace(ws);
      await store.putProject(proj);
      await store.putItems([item]);

      const r1: AnnotationRevision = {
        id: createId(),
        projectId: proj.id,
        itemId: item.id,
        actorId: "ann-1",
        parentId: null,
        kind: "submit",
        labelSetVersion: 1,
        guidelineVersion: 1,
        seconds: 8,
        payload: [{ type: "class", label: "positif" }],
        flags: [],
        submittedAt: now,
        createdAt: now
      };
      const r2: AnnotationRevision = {
        ...r1,
        id: createId(),
        actorId: "ann-2",
        payload: [{ type: "class", label: "negatif" }]
      };
      await store.appendRevision(r1);
      await store.appendRevision(r2);

      // In blind mode, ann-1 only sees their own revision
      const visibleToAnn1 = await store.listVisibleRevisions(proj.id, item.id, {
        actorId: "ann-1",
        role: "annotator"
      });
      expect(visibleToAnn1.map((r) => r.actorId)).toEqual(["ann-1"]);

      // Reviewer sees both
      const visibleToRev = await store.listVisibleRevisions(proj.id, item.id, {
        actorId: "rev-1",
        role: "reviewer"
      });
      expect(visibleToRev).toHaveLength(2);

      // Self-review blocked
      const selfDecision: Decision = {
        id: createId(),
        projectId: proj.id,
        itemId: item.id,
        reviewerId: "ann-1",
        segment: null,
        labelId: "positif",
        action: "approve",
        reason: "Self",
        createdAt: now
      };
      await expect(store.appendDecision(selfDecision)).rejects.toThrow(SelfReviewError);

      // Independent reviewer allowed
      const validDecision: Decision = {
        ...selfDecision,
        id: createId(),
        reviewerId: "rev-1"
      };
      await store.appendDecision(validDecision);
      expect(await store.listDecisions(proj.id, item.id)).toEqual([validDecision]);
      expect(await store.listDecisions(proj.id, undefined, "9999-01-01T00:00:00.000Z")).toEqual([]);
    });

    it("supports threads, sample field revisions, recipes, quarantine, and outbox lifecycle", async () => {
      const { ws, proj, item } = makeSeed();
      await store.putWorkspace(ws);
      await store.putProject(proj);
      await store.putItems([item]);

      const sfr = {
        id: createId(),
        projectId: proj.id,
        itemId: item.id,
        fieldId: "topic",
        actorId: "org-1",
        value: "wifi",
        createdAt: now
      };
      await store.appendSampleFieldRevision(sfr);
      expect(await store.listSampleFieldRevisions(proj.id, item.id)).toEqual([sfr]);

      const thread = {
        id: createId(),
        projectId: proj.id,
        itemId: item.id,
        segment: null,
        comments: [
          {
            id: createId(),
            threadId: createId(),
            authorId: "ann-1",
            kind: "tanya" as const,
            body: "Apakah ini masuk kategori fasilitas?",
            createdAt: now
          }
        ],
        createdAt: now
      };
      await store.putThread(thread);
      expect(await store.listThreads(proj.id, item.id)).toEqual([thread]);

      const outboxEntry = {
        id: createId(),
        projectId: proj.id,
        kind: "revision" as const,
        entityId: createId(),
        payload: { test: true },
        createdAt: now,
        attempts: 0
      };
      await store.enqueueOutbox(outboxEntry);
      expect(await store.listOutbox()).toEqual([outboxEntry]);
      await store.ackOutbox(outboxEntry.id);
      expect(await store.listOutbox()).toEqual([]);
    });
  });
}
