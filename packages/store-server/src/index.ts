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
      credentials: "include",
      ...init,
      headers: {
        "content-type": "application/json",
        ...(base ? { origin: new URL(base).origin } : {}),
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
        credentials: "include",
        headers: { "content-type": "application/json", ...(base ? { origin: new URL(base).origin } : {}) },
        body: JSON.stringify(rev)
      });
      if (res.status === 409) {
        const body = (await res.json()) as { latestRevision: AnnotationRevision };
        throw new RevisionConflictError(rev.itemId, rev.parentId, body.latestRevision);
      }
      if (!res.ok) throw new Error(`appendRevision failed: ${res.status}`);
    },
    async listRevisions(projectId, itemId, since) {
      const q = itemId ? `?itemId=${encodeURIComponent(itemId)}` : since ? `?since=${encodeURIComponent(since)}` : "";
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
        credentials: "include",
        headers: { "content-type": "application/json", ...(base ? { origin: new URL(base).origin } : {}) },
        body: JSON.stringify(dec)
      });
      if (res.status === 403) {
        throw new SelfReviewError(dec.itemId, dec.reviewerId);
      }
      if (!res.ok) throw new Error(`appendDecision failed: ${res.status}`);
    },
    async listDecisions(projectId, itemId, since) {
      const q = itemId ? `?itemId=${encodeURIComponent(itemId)}` : since ? `?since=${encodeURIComponent(since)}` : "";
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

/** First-screen text set by whoever runs the server. */
export interface WelcomeText {
  title: { id: string; en: string };
  lead: { id: string; en: string };
  example?: "masks";
}

export interface Person {
  id: string;
  name: string;
  email: string | null;
  role: "admin" | "organizer" | "annotator" | "reviewer";
  mayReset: boolean;
  mayRemove: boolean;
  /** Set only for people this viewer may reset. */
  resetRequest: { at: string; linkCreated: boolean } | null;
}

/** One card on the Projects page. Counts cover the whole team for managers, and only own work for others. */
export interface ProjectSummary {
  id: string;
  total: number;
  done: number;
  lastActivity: string | null;
  resetRequests: number;
}

export interface InvitationRow {
  id: string;
  email: string | null;
  role: "admin" | "organizer" | "annotator" | "reviewer";
  expiresAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface AuthMeResponse {
  authenticated: boolean;
  hasAdmin?: boolean;
  user?: {
    id: string;
    username: string | null;
    displayName?: string | null;
    email: string | null;
    role: "admin" | "organizer" | "annotator" | "reviewer";
    totpEnabled: boolean;
  };
  session?: {
    id: string;
    aal: number;
    requiresTotp: boolean;
    recentAuthValid: boolean;
    maySkipCurrentPassword?: boolean;
  };
  projectIds?: string[];
}

export interface SessionSummary {
  id: string;
  deviceLabel: string;
  authMethod: string;
  aal: number;
  createdAt: string;
  lastSeenAt: string;
}

export interface ActivityEventRow {
  id: string;
  at: string;
  actor_label: string;
  actor_role: string | null;
  category: string;
  action: string;
  result: string;
  reason: string | null;
}

export function createAuthClient(
  baseUrl: string,
  fetchImpl?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
) {
  const base = baseUrl.replace(/\/$/, "");
  const f = fetchImpl ?? fetch;

  async function call<T>(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data: T }> {
    const res = await f(`${base}${path}`, {
      credentials: "include",
      ...init,
      headers: {
        "content-type": "application/json",
        ...(base ? { origin: new URL(base).origin } : {}),
        ...init?.headers
      }
    });
    const data = (await res.json().catch(() => ({}))) as T;
    return { ok: res.ok, status: res.status, data };
  }

  return {
    health: () => call<{ ok: boolean; dialect: string; hasAdmin: boolean; smtpVerified: boolean; welcome?: WelcomeText | null; authProviders?: Array<{ id: string; available: boolean }> }>("/api/health"),
    me: () => call<AuthMeResponse>("/api/auth/me"),
    setupAdmin: (body: { token: string; username: string; password: string; deviceLabel?: string }) =>
      call<{ ok?: boolean; error?: string; requiresTotp?: boolean }>("/api/auth/setup-admin", {
        method: "POST",
        body: JSON.stringify(body)
      }),
    requestLink: (body: { email: string; deviceLabel?: string }) =>
      call<{ message: string }>("/api/auth/request-link", {
        method: "POST",
        body: JSON.stringify(body)
      }),
    redeem: (body: { token?: string; email?: string; otp?: string; deviceLabel?: string }) =>
      call<{ ok?: boolean; error?: string; requiresTotp?: boolean }>("/api/auth/redeem", {
        method: "POST",
        body: JSON.stringify(body)
      }),
    login: (body: { username: string; password: string; deviceLabel?: string }) =>
      call<{ ok?: boolean; error?: string; requiresTotp?: boolean; retryAfterMs?: number }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify(body)
      }),
    changePassword: (body: { current: string; next: string }) =>
      call<{ error?: string }>("/api/auth/password", { method: "POST", body: JSON.stringify(body) }),
    resetPassword: (body: { token: string; password: string }) =>
      call<{ error?: string }>("/api/auth/reset-password", { method: "POST", body: JSON.stringify(body) }),
    requestReset: (body: { email: string }) =>
      call<{ error?: string }>("/api/auth/request-reset", { method: "POST", body: JSON.stringify(body) }),
    dismissResetRequest: (projectId: string, userId: string) =>
      call<{ error?: string }>(
        `/api/projects/${encodeURIComponent(projectId)}/people/${encodeURIComponent(userId)}/reset-request`,
        { method: "DELETE" }
      ),
    projectSummaries: () => call<{ projects?: ProjectSummary[]; error?: string }>("/api/projects/summary"),
    listPeople: (projectId: string) =>
      call<{ people: Person[] }>(`/api/projects/${encodeURIComponent(projectId)}/people`),
    createResetLink: (projectId: string, userId: string) =>
      call<{ url?: string; expiresAt?: string; error?: string }>(
        `/api/projects/${encodeURIComponent(projectId)}/people/${encodeURIComponent(userId)}/reset-link`,
        { method: "POST" }
      ),
    removePerson: (projectId: string, userId: string) =>
      call<{ ok?: boolean; error?: string }>(
        `/api/projects/${encodeURIComponent(projectId)}/people/${encodeURIComponent(userId)}`,
        { method: "DELETE" }
      ),
    logout: () => call<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
    setupTotp: () => call<{ secretHex: string; recoveryCodes: string[] }>("/api/auth/totp/setup", { method: "POST" }),
    verifyTotp: (code: string) =>
      call<{ ok?: boolean; error?: string }>("/api/auth/totp/verify", {
        method: "POST",
        body: JSON.stringify({ code })
      }),
    redeemRecovery: (code: string) =>
      call<{ ok?: boolean; error?: string }>("/api/auth/totp/recovery", {
        method: "POST",
        body: JSON.stringify({ code })
      }),
    listSessions: () =>
      call<{ sessions: SessionSummary[]; currentSessionId: string | null }>("/api/auth/sessions"),
    revokeSession: (id: string) =>
      call<{ ok: boolean }>(`/api/auth/sessions/${encodeURIComponent(id)}`, { method: "DELETE" }),
    revokeOtherSessions: () =>
      call<{ ok: boolean }>("/api/auth/sessions/revoke-others", { method: "POST" }),
    createInvitation: (body: { projectId: string; role: string; email?: string | null }) =>
      call<{ ok?: boolean; id?: string; inviteUrl?: string; expiresAt?: string; error?: string }>("/api/invitations", {
        method: "POST",
        body: JSON.stringify(body)
      }),
    listInvitations: (projectId: string) =>
      call<{ invitations: InvitationRow[] }>(`/api/invitations?projectId=${encodeURIComponent(projectId)}`),
    revokeInvitation: (projectId: string, id: string) =>
      call<{ ok?: boolean; error?: string }>(
        `/api/invitations/${encodeURIComponent(id)}?projectId=${encodeURIComponent(projectId)}`,
        { method: "DELETE" }
      ),
    refreshInvitation: (projectId: string, id: string) =>
      call<{ ok?: boolean; id?: string; inviteUrl?: string; expiresAt?: string; error?: string }>(
        `/api/invitations/${encodeURIComponent(id)}/refresh?projectId=${encodeURIComponent(projectId)}`,
        { method: "POST" }
      ),
    acceptInvitation: (body: {
      token: string;
      username: string;
      password: string;
      displayName?: string;
      deviceLabel?: string;
    }) =>
      call<{ ok?: boolean; error?: string; projectId?: string }>("/api/invitations/accept", {
        method: "POST",
        body: JSON.stringify(body)
      }),
    listWebhooks: (projectId: string) =>
      call<{ webhooks: Array<{ id: string; url: string; events: string[]; enabled: boolean }> }>(
        `/api/projects/${encodeURIComponent(projectId)}/webhooks`
      ),
    createWebhook: (projectId: string, body: { url: string; events?: string[] }) =>
      call<{ ok?: boolean; id?: string; secret?: string; error?: string }>(
        `/api/projects/${encodeURIComponent(projectId)}/webhooks`,
        { method: "POST", body: JSON.stringify(body) }
      ),
    deleteWebhook: (projectId: string, wid: string) =>
      call<{ ok: boolean }>(
        `/api/projects/${encodeURIComponent(projectId)}/webhooks/${encodeURIComponent(wid)}`,
        { method: "DELETE" }
      ),
    listAgentTokens: (projectId?: string) =>
      call<{ tokens: Array<{ id: string; name: string; scopes: string[]; expiresAt: string; revokedAt: string | null }> }>(
        projectId ? `/api/admin/agent-tokens?projectId=${encodeURIComponent(projectId)}` : "/api/admin/agent-tokens"
      ),
    createAgentToken: (body: { projectId: string; name: string; scopes?: string[] }) =>
      call<{ ok?: boolean; id?: string; rawToken?: string; error?: string }>("/api/admin/agent-tokens", {
        method: "POST",
        body: JSON.stringify(body)
      }),
    revokeAgentToken: (id: string) =>
      call<{ ok: boolean }>(`/api/admin/agent-tokens/${encodeURIComponent(id)}`, { method: "DELETE" }),
    getActivity: () =>
      call<{ events: ActivityEventRow[]; alerts: Array<{ kind: string; detail: string }> }>("/api/activity")
  };
}
