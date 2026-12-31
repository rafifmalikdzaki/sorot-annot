import type { Role } from "@sorot/core";

export type RouteKey =
  | "projects"
  | "new-project"
  | "home"
  | "data"
  | "work"
  | "review"
  | "results"
  | "team"
  | "setup"
  | "settings"
  | "learn"
  | "tour"
  | "practice"
  | "account";

/** Screens inside one project, and the word each one has in the address. */
const SECTIONS = {
  home: "overview",
  data: "data",
  work: "label",
  review: "review",
  results: "results",
  team: "team",
  setup: "setup"
} as const satisfies Partial<Record<RouteKey, string>>;
type ProjectRoute = keyof typeof SECTIONS;

const PAGES: Record<Exclude<RouteKey, ProjectRoute>, string> = {
  projects: "projects",
  "new-project": "projects/new",
  settings: "settings",
  learn: "learn",
  tour: "learn/tour",
  practice: "learn/practice",
  account: "account"
};

export interface Address {
  route: RouteKey;
  projectId: string | null;
}

/** What decides which screens someone has. */
export interface Viewer {
  role: Role;
  /** The open project checks personal data. */
  verifying: boolean;
  /** Signed in to a server, rather than working in this browser only. */
  online: boolean;
}

export const isManager = (role: Role) => role === "admin" || role === "organizer";
export const isProjectRoute = (route: RouteKey): route is ProjectRoute => Object.hasOwn(SECTIONS, route);
/** Screens above any one project. Opening one leaves the project. */
export const isLobby = (route: RouteKey) => route === "projects" || route === "new-project";

export function addressOf(route: RouteKey, projectId: string | null): string {
  if (!isProjectRoute(route)) return `#/${PAGES[route]}`;
  return projectId ? `#/projects/${encodeURIComponent(projectId)}/${SECTIONS[route]}` : "#/projects";
}

export function readAddress(hash: string): Address | null {
  const path = hash.replace(/^#\/?/, "").replace(/\/+$/, "");
  const page = (Object.keys(PAGES) as Array<keyof typeof PAGES>).find((key) => PAGES[key] === path);
  if (page) return { route: page, projectId: null };
  const [root, id, section = SECTIONS.home, ...rest] = path.split("/");
  const route = (Object.keys(SECTIONS) as ProjectRoute[]).find((key) => SECTIONS[key] === section);
  if (root !== "projects" || !id || !route || rest.length > 0) return null;
  try {
    return { route, projectId: decodeURIComponent(id) };
  } catch {
    return null;
  }
}

export function projectMenu({ role, verifying, online }: Viewer): RouteKey[] {
  if (role === "annotator") return ["home", "work"];
  if (role === "reviewer") return verifying ? ["home", "work", "review", "results"] : ["home", "review", "results"];
  return ["home", "data", "work", "review", "results", ...(online ? (["team"] as const) : []), "setup"];
}

export function mayOpen(route: RouteKey, viewer: Viewer): boolean {
  if (isProjectRoute(route)) return projectMenu(viewer).includes(route);
  return route !== "new-project" || isManager(viewer.role);
}

/** Where a project opens: managers on its overview, everyone else on their own work. */
export function startRoute({ role, verifying }: Viewer): RouteKey {
  if (isManager(role)) return "home";
  return role === "annotator" || verifying ? "work" : "review";
}
