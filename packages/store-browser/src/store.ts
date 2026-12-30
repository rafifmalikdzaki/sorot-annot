import {
  RevisionConflictError,
  SelfReviewError,
  type AnnotationRevision,
  isSubmitted,
  type Capabilities,
  type Decision,
  type StorePort
} from "@sorot/core";
import { SorotBrowserDb } from "./db.js";

export const BROWSER_CAPABILITIES: Capabilities = {
  auth: false,
  serverEnforcedBlindMode: false,
  offlineOnly: true,
  supportsSync: false,
  supportsMediaProxy: false,
  supportsWebhooks: false,
  supportsAgentApi: false
};

export function createBrowserStore(dbName = "sorot-browser-db"): StorePort {
  const db = new SorotBrowserDb(dbName);

  return {
    capabilities: BROWSER_CAPABILITIES,

    async putWorkspace(workspace) {
      await db.workspaces.put(workspace);
    },
    async getWorkspace(id) {
      return (await db.workspaces.get(id)) ?? null;
    },
    async listWorkspaces() {
      return db.workspaces.toArray();
    },

    async putProject(project) {
      await db.projects.put(project);
    },
    async getProject(id) {
      return (await db.projects.get(id)) ?? null;
    },
    async listProjects(workspaceId) {
      if (workspaceId) {
        return db.projects.where("workspaceId").equals(workspaceId).toArray();
      }
      return db.projects.toArray();
    },

    async putMember(member) {
      await db.members.put(member);
    },
    async listMembers(projectId) {
      return db.members.where("projectId").equals(projectId).toArray();
    },

    async putLabelSetVersion(version) {
      await db.labelSetVersions.put(version);
    },
    async listLabelSetVersions(projectId) {
      return db.labelSetVersions.where("projectId").equals(projectId).sortBy("version");
    },

    async putGuidelineVersion(version) {
      await db.guidelineVersions.put(version);
    },
    async listGuidelineVersions(projectId) {
      return db.guidelineVersions.where("projectId").equals(projectId).sortBy("version");
    },

    async putItems(items) {
      await db.items.bulkPut([...items]);
    },
    async getItem(id) {
      return (await db.items.get(id)) ?? null;
    },
    async listItems(projectId) {
      return db.items.where("projectId").equals(projectId).toArray();
    },

    async putAssignment(assignment) {
      await db.assignments.put(assignment);
    },
    async listAssignments(projectId) {
      return db.assignments.where("projectId").equals(projectId).toArray();
    },

    async appendRevision(revision: AnnotationRevision) {
      await db.transaction("rw", db.revisions, async () => {
        const existingSameId = await db.revisions.get(revision.id);
        if (existingSameId) {
          // Idempotent retry by device-generated ULID
          return;
        }

        const actorRevs = await db.revisions
          .where("[projectId+itemId]")
          .equals([revision.projectId, revision.itemId])
          .filter((r) => r.actorId === revision.actorId)
          .sortBy("createdAt");

        const latest = actorRevs[actorRevs.length - 1];
        if (latest && revision.parentId !== latest.id) {
          throw new RevisionConflictError(revision.itemId, revision.parentId, latest);
        }

        await db.revisions.add(revision);
      });
    },

    async listRevisions(projectId, itemId, since = "") {
      if (itemId) {
        return db.revisions
          .where("[projectId+itemId]")
          .equals([projectId, itemId])
          .sortBy("createdAt");
      }
      return db.revisions.where("projectId").equals(projectId).filter((r) => r.createdAt >= since).sortBy("createdAt");
    },

    async listVisibleRevisions(projectId, itemId, viewer) {
      const project = await db.projects.get(projectId);
      const all = await db.revisions
        .where("[projectId+itemId]")
        .equals([projectId, itemId])
        .sortBy("createdAt");

      if (viewer.role === "annotator") {
        if (project?.blindMode !== false) {
          return all.filter((r) => r.actorId === viewer.actorId);
        }
        const actorSubmitted = all.some(
          (r) => r.actorId === viewer.actorId && isSubmitted(r)
        );
        return actorSubmitted ? all : all.filter((r) => r.actorId === viewer.actorId);
      }

      return all;
    },

    async appendDecision(decision: Decision) {
      await db.transaction("rw", [db.revisions, db.decisions], async () => {
        const existing = await db.decisions.get(decision.id);
        if (existing) return;

        const revs = await db.revisions
          .where("[projectId+itemId]")
          .equals([decision.projectId, decision.itemId])
          .toArray();

        if (revs.some((r) => r.actorId === decision.reviewerId)) {
          throw new SelfReviewError(decision.itemId, decision.reviewerId);
        }

        await db.decisions.add(decision);
      });
    },

    async listDecisions(projectId, itemId, since = "") {
      if (itemId) {
        return db.decisions
          .where("[projectId+itemId]")
          .equals([projectId, itemId])
          .sortBy("createdAt");
      }
      return db.decisions.where("projectId").equals(projectId).filter((r) => r.createdAt >= since).sortBy("createdAt");
    },

    async appendSampleFieldRevision(rev) {
      const existing = await db.sampleFieldRevisions.get(rev.id);
      if (existing) return;
      await db.sampleFieldRevisions.add(rev);
    },

    async listSampleFieldRevisions(projectId, itemId) {
      const all = await db.sampleFieldRevisions
        .where("projectId")
        .equals(projectId)
        .sortBy("createdAt");
      return itemId ? all.filter((r) => r.itemId === itemId) : all;
    },

    async putThread(thread) {
      await db.threads.put(thread);
    },
    async listThreads(projectId, itemId) {
      const all = await db.threads.where("projectId").equals(projectId).toArray();
      return itemId ? all.filter((t) => t.itemId === itemId) : all;
    },

    async putImportRecipe(recipe) {
      await db.importRecipes.put(recipe);
    },
    async listImportRecipes(projectId) {
      return db.importRecipes.where("projectId").equals(projectId).sortBy("version");
    },

    async putQuarantineRows(rows) {
      await db.quarantineRows.bulkPut([...rows]);
    },
    async listQuarantineRows(projectId) {
      return db.quarantineRows.where("projectId").equals(projectId).toArray();
    },

    async enqueueOutbox(entry) {
      await db.outbox.put(entry);
    },
    async listOutbox() {
      return db.outbox.orderBy("createdAt").toArray();
    },
    async ackOutbox(id) {
      await db.outbox.delete(id);
    },

    async close() {
      db.close();
      await db.delete();
    }
  };
}
