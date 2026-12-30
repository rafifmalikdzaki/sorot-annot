import {
  RevisionConflictError,
  SelfReviewError,
  type AnnotationRevision,
  type Capabilities,
  type Decision,
  type OutboxEntry,
  type StorePort
} from "@sorot/core";

export const SERVER_CAPABILITIES: Capabilities = {
  auth: true,
  serverEnforcedBlindMode: true,
  offlineOnly: false,
  supportsSync: true,
  supportsMediaProxy: true,
  supportsWebhooks: true,
  supportsAgentApi: true
};

export interface ServerStoreOptions {
  baseUrl: string;
  fetchImpl?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

/**
 * HTTP adapter implementing StorePort against @sorot/server.
 * Maintains an in-memory outbox queue for offline sync contract compatibility.
 */
export function createServerStore(opts: ServerStoreOptions): StorePort {
  const base = opts.baseUrl.replace(/\/$/, "");
  const f = opts.fetchImpl ?? fetch;
  const outbox: OutboxEntry[] = [];

  async function reqJson<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await f(`${base}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...init?.headers
      }
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      throw Object.assign(new Error(JSON.stringify(errBody)), { status: res.status, body: errBody });
    }
    return (await res.json()) as T;
  }

  return {
    capabilities: SERVER_CAPABILITIES,

    async putWorkspace(ws) {
      await reqJson(`/api/store/workspaces/${ws.id}`, { method: "PUT", body: JSON.stringify(ws) });
    },
    async getWorkspace(id) {
      return reqJson(`/api/store/workspaces/${id}`);
    },
    async listWorkspaces() {
      return reqJson("/api/store/workspaces");
    },

    async putProject(p) {
      await reqJson(`/api/store/projects/${p.id}`, { method: "PUT", body: JSON.stringify(p) });
    },
    async getProject(id) {
      return reqJson(`/api/store/projects/${id}`);
    },
    async listProjects(wsId) {
      return reqJson(wsId ? `/api/store/projects?workspaceId=${encodeURIComponent(wsId)}` : "/api/store/projects");
    },

    async putMember(m) {
      await reqJson(`/api/store/members/${m.id}`, { method: "PUT", body: JSON.stringify(m) });
    },
    async listMembers(projectId) {
      return reqJson(`/api/store/projects/${projectId}/members`);
    },

    async putLabelSetVersion(v) {
      await reqJson(`/api/store/label-sets/${v.id}`, { method: "PUT", body: JSON.stringify(v) });
    },
    async listLabelSetVersions(projectId) {
      return reqJson(`/api/store/projects/${projectId}/label-sets`);
    },

    async putGuidelineVersion(v) {
      await reqJson(`/api/store/guidelines/${v.id}`, { method: "PUT", body: JSON.stringify(v) });
    },
    async listGuidelineVersions(projectId) {
      return reqJson(`/api/store/projects/${projectId}/guidelines`);
    },

    async putItems(items) {
      await reqJson("/api/store/items/bulk", { method: "POST", body: JSON.stringify(items) });
    },
    async getItem(id) {
      return reqJson(`/api/store/items/${id}`);
    },
    async listItems(projectId) {
      return reqJson(`/api/store/projects/${projectId}/items`);
    },

    async putAssignment(a) {
      await reqJson(`/api/store/assignments/${a.id}`, { method: "PUT", body: JSON.stringify(a) });
    },
    async listAssignments(projectId) {
      return reqJson(`/api/store/projects/${projectId}/assignments`);
    },

    async appendRevision(rev: AnnotationRevision) {
      const res = await f(`${base}/api/store/revisions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(rev)
      });
      if (res.status === 409) {
        const body = (await res.json()) as { latestRevision: AnnotationRevision };
        throw new RevisionConflictError(rev.itemId, rev.parentId, body.latestRevision);
      }
      if (!res.ok) throw new Error(`appendRevision failed: ${res.status}`);
    },
    async listRevisions(projectId, itemId) {
      const q = itemId ? `?itemId=${encodeURIComponent(itemId)}` : "";
      return reqJson(`/api/store/projects/${projectId}/revisions${q}`);
    },
    async listVisibleRevisions(projectId, itemId, viewer) {
      return reqJson(
        `/api/store/projects/${projectId}/revisions/visible?itemId=${encodeURIComponent(itemId)}&actorId=${encodeURIComponent(viewer.actorId)}&role=${encodeURIComponent(viewer.role)}`
      );
    },

    async appendDecision(dec: Decision) {
      const res = await f(`${base}/api/store/decisions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(dec)
      });
      if (res.status === 403) {
        throw new SelfReviewError(dec.itemId, dec.reviewerId);
      }
      if (!res.ok) throw new Error(`appendDecision failed: ${res.status}`);
    },
    async listDecisions(projectId, itemId) {
      const q = itemId ? `?itemId=${encodeURIComponent(itemId)}` : "";
      return reqJson(`/api/store/projects/${projectId}/decisions${q}`);
    },

    async appendSampleFieldRevision(rev) {
      await reqJson("/api/store/sample-field-revisions", {
        method: "POST",
        body: JSON.stringify(rev)
      });
    },
    async listSampleFieldRevisions(projectId, itemId) {
      const q = itemId ? `?itemId=${encodeURIComponent(itemId)}` : "";
      return reqJson(`/api/store/projects/${projectId}/sample-field-revisions${q}`);
    },

    async putThread(t) {
      await reqJson(`/api/store/threads/${t.id}`, { method: "PUT", body: JSON.stringify(t) });
    },
    async listThreads(projectId, itemId) {
      const q = itemId ? `?itemId=${encodeURIComponent(itemId)}` : "";
      return reqJson(`/api/store/projects/${projectId}/threads${q}`);
    },

    async putImportRecipe(r) {
      await reqJson(`/api/store/recipes/${r.id}`, { method: "PUT", body: JSON.stringify(r) });
    },
    async listImportRecipes(projectId) {
      return reqJson(`/api/store/projects/${projectId}/recipes`);
    },

    async putQuarantineRows(rows) {
      await reqJson("/api/store/quarantine/bulk", { method: "POST", body: JSON.stringify(rows) });
    },
    async listQuarantineRows(projectId) {
      return reqJson(`/api/store/projects/${projectId}/quarantine`);
    },

    async enqueueOutbox(entry) {
      outbox.push(entry);
    },
    async listOutbox() {
      return [...outbox];
    },
    async ackOutbox(id) {
      const idx = outbox.findIndex((e) => e.id === id);
      if (idx >= 0) outbox.splice(idx, 1);
    },

    async close() {
      // Stateless HTTP client
    }
  };
}
