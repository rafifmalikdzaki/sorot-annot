import { isSubmitted, type Project, type StorePort } from "@sorot/core";
import { createAuthClient, type ProjectSummary } from "@sorot/store-server";
import { isManager } from "../../app/routes";
import type { AppState } from "../../app/store";

/** The same numbers the server gives, counted from what this browser holds. */
async function countHere(store: StorePort, project: Project, state: Pick<AppState, "role" | "actorId">): Promise<ProjectSummary> {
  const [items, revisions, decisions] = await Promise.all([
    store.listItems(project.id),
    store.listRevisions(project.id),
    store.listDecisions(project.id)
  ]);
  const everyone = isManager(state.role);
  const answers = revisions.filter((r) => isSubmitted(r) && (everyone || r.actorId === state.actorId));
  const decided = decisions.filter((d) => everyone || d.reviewerId === state.actorId);
  const done = state.role === "reviewer" ? decided : answers;
  return {
    id: project.id,
    total: items.length,
    done: new Set(done.map((x) => x.itemId)).size,
    lastActivity: [...answers, ...decided].map((x) => x.createdAt).sort().at(-1) ?? null,
    resetRequests: 0
  };
}

export async function loadSummaries(state: AppState): Promise<Map<string, ProjectSummary>> {
  const { store, projects, apiBaseUrl } = state;
  if (!store.capabilities.auth) {
    return new Map((await Promise.all(projects.map((p) => countHere(store, p, state)))).map((s) => [s.id, s]));
  }
  const res = await createAuthClient(apiBaseUrl).projectSummaries();
  if (!res.ok || !res.data.projects) throw new Error(res.data.error ?? `HTTP ${res.status}`);
  return new Map(res.data.projects.map((s) => [s.id, s]));
}
