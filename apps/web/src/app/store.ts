import { create } from "zustand";
import {
  createId,
  type AnnotationRevision,
  type CommentKind,
  type Decision,
  type GuidelineVersion,
  type ImportRecipe,
  type Item,
  type Label,
  type LabelSetVersion,
  type Member,
  type MetricDefinition,
  type Project,
  type QuarantineRow,
  type Role,
  type SampleField,
  type SampleFieldRevision,
  type StorePort,
  type Thread,
  type Workspace
} from "@sorot/core";
import { createAuthClient, type Person, type WelcomeText, createServerStore, type AuthMeResponse } from "@sorot/store-server";
import { instantiateTemplate, validateTemplate, type BuiltinTemplateId, type ProjectTemplate } from "@sorot/template";
import { detectInitialLocale, type SupportedLocale } from "@sorot/i18n";
import { readLabelMode, saveLabelMode, type LabelMode } from "../ui/labelMode";
import { applyTheme, readTheme, type Theme } from "../ui/theme";
import { addressOf, isLobby, isManager, isProjectRoute, mayOpen, readAddress, startRoute, type RouteKey, type Viewer } from "./routes";

export type { RouteKey } from "./routes";

export interface AppState {
  store: StorePort;
  apiBaseUrl: string;
  authState: AuthMeResponse | null;
  /** The server answers but cannot work right now; never fall back to browser-only data then. */
  serverDown: boolean;
  emailSignIn: boolean;
  welcome: WelcomeText | null;
  locale: SupportedLocale;
  theme: Theme;
  labelMode: LabelMode;
  role: Role;
  actorId: string;
  actorName: string;
  route: RouteKey;
  tourCompleted: boolean;
  workspace: Workspace | null;
  projects: Project[];
  activeProjectId: string | null;
  templates: Record<string, ProjectTemplate>;
  items: Item[];
  /** How many rows the open project has. The browser may hold only the current page or queue. */
  itemTotal: number;
  overview: {
    total: number;
    answered: number;
    open: number;
    partial: number;
    decision: number;
    done: number;
    labels?: Array<{ label: string; n: number }>;
    people?: Array<{ actorId: string; n: number }>;
    days?: Array<{ day: string; n: number }>;
  } | null;
  reviewAfter: number;
  reviewNext: number | null;
  /** Rows this annotator has already submitted. Used so discussions open after the batch moves on. */
  submittedItemIds: string[];
  revisions: AnnotationRevision[];
  decisions: Decision[];
  threads: Thread[];
  labelSets: LabelSetVersion[];
  guidelines: GuidelineVersion[];
  sampleFieldRevisions: SampleFieldRevision[];
  recipes: ImportRecipe[];
  quarantineRows: QuarantineRow[];
  members: Member[];
  ready: boolean;
  /** A project is being fetched; its screens would be empty until then. */
  opening: boolean;
  openFailed: boolean;

  setLocale: (locale: SupportedLocale) => void;
  setTheme: (theme: Theme) => void;
  setLabelMode: (mode: LabelMode) => void;
  setRole: (role: Role) => void;
  setActorName: (name: string) => void;
  setRoute: (route: RouteKey) => void;
  completeTour: () => void;
  resetTour: () => void;
  hydrate: () => Promise<void>;
  /** People on the active project, for organizers and admins. Includes open password reset requests. */
  people: Person[];
  loadPeople: () => Promise<void>;
  refreshAuth: (early?: Awaited<ReturnType<ReturnType<typeof createAuthClient>["me"]>>) => Promise<void>;
  /** Loads a project's data. False when another project was opened meanwhile, so this one was dropped. */
  selectProject: (projectId: string) => Promise<boolean>;
  /** Goes to a project, on the asked screen when this person has it. */
  openProject: (projectId: string, route?: RouteKey, replace?: boolean) => Promise<void>;
  /** Shows what the address asks for, or this person's own starting place. */
  followAddress: () => Promise<void>;
  /** Changes the open project's name, description or archived state. */
  updateProject: (patch: Partial<Pick<Project, "name" | "description" | "archivedAt" | "annotatorsPerItem" | "blindMode">>) => Promise<void>;
  createProject: (input: {
    name: string;
    description: string;
    templateId: BuiltinTemplateId;
    templateLocale: "id" | "en";
    perItem: number;
    blindMode: boolean;
    loadSamples: boolean;
  }) => Promise<Project>;
  appendItems: (newItems: Item[], newQuarantine?: QuarantineRow[], recipe?: ImportRecipe) => Promise<void>;
  appendRevision: (rev: AnnotationRevision) => Promise<void>;
  appendDecision: (dec: Decision) => Promise<void>;
  /** Adds answers, decisions and comments that arrived since the project was loaded. */
  refreshActivity: () => Promise<void>;
  /** Loads every row through the chunked job API, for review and export. */
  loadFullProject: () => Promise<void>;
  /** Loads the first page of rows again, so the results feed is not stuck on the review queue. */
  loadFeedRows: () => Promise<void>;
  /** Loads the rows waiting for a reviewer, one page at a time. */
  loadReviewPage: (after?: number) => Promise<void>;
  /** Asks the server for the next reserved labeling batch. */
  claimNextBatch: () => Promise<void>;
  saveThread: (thread: Thread) => Promise<void>;
  /** Adds a message: to a thread, or as the start of a new one about a row or part of its text. */
  addComment: (input: { itemId: string; threadId?: string; segment?: Thread["segment"]; kind: CommentKind; body: string }) => Promise<void>;
  changeThread: (threadId: string, change: Partial<Pick<Thread, "doneAt" | "rule">>) => Promise<void>;
  loadThreads: () => Promise<void>;
  /** Adds rules picked from comments to a new guideline version. */
  publishRules: (rules: Array<{ threadId: string; text: string }>) => Promise<void>;
  saveNewLabelSet: (labels: Label[], sampleFields: SampleField[]) => Promise<void>;
  saveField: (field: SampleField) => Promise<void>;
  saveFormulas: (change: (formulas: MetricDefinition[]) => MetricDefinition[]) => Promise<void>;
  /** Refuses with an error when `basedOn` is set and a newer guideline already exists. */
  saveNewGuideline: (markdown: string, basedOn?: number) => Promise<void>;
  saveTemplate: (tpl: ProjectTemplate) => Promise<void>;
  appendSampleFieldRevision: (rev: SampleFieldRevision) => Promise<void>;
  mergeBundleData: (data: {
    items: Item[];
    revisions: AnnotationRevision[];
    decisions: Decision[];
    threads: Thread[];
    labelSetVersions?: LabelSetVersion[];
  }) => Promise<{ addedItems: number; addedRevisions: number }>;
}

const DEFAULT_SAMPLES_ID = [
  "Wifi di gedung F sering putus saat jam kuliah pagi.",
  "Dosennya sabar banget dan materi mudah dipahami.",
  "Antrean KRS online error terus dari jam 8 sampai siang.",
  "Perpustakaan pusat sekarang nyaman dan dingin.",
  "Parkiran motor penuh banget sejak semester baru dimulai.",
  "Pelayanan TU cepat, surat aktif kuliah jadi sehari.",
  "AC di ruang kelas 304 bocor dan berisik.",
  "Beasiswa lab membantu penelitian skripsi kami.",
  "Jadwal praktikum bentrok tapi belum ada pengumuman revisi.",
  "Kantin fakultas makin bersih dan harganya terjangkau."
];

const LANG_KEY = "sorot-lang";
const TOUR_KEY = "sorot-tour-done";
const SERVER_KEY = "sorot-uses-server";
const TPL_KEY = "sorot-templates";

function readStorage(key: string): string | null {
  try {
    return typeof localStorage !== "undefined" ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

function loadTemplates(): Record<string, ProjectTemplate> {
  try {
    const raw = readStorage(TPL_KEY);
    return raw ? (JSON.parse(raw) as Record<string, ProjectTemplate>) : {};
  } catch {
    return {};
  }
}

function makeHash(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv:${(h >>> 0).toString(16)}`;
}

const NO_PROJECT = {
  people: [], activeProjectId: null, items: [], itemTotal: 0, overview: null, submittedItemIds: [], revisions: [], decisions: [], threads: [], labelSets: [], reviewAfter: 0, reviewNext: null,
  guidelines: [], sampleFieldRevisions: [], recipes: [], quarantineRows: [], members: []
} satisfies Partial<AppState>;

const SIGNED_OUT = {
  ...NO_PROJECT, projects: [], route: "projects", opening: false, openFailed: false, ready: true
} satisfies Partial<AppState>;

/** Counts project switches, so a slow reply for one project never lands in another. */
let turn = 0;
/** The review queue holds only rows waiting for a decision. The feed needs the ordinary row page. */
let itemScope: "rows" | "review" = "rows";
let pageTurn = 0;
const reviewing = () => itemScope === "review";

function viewer(state: AppState, projectId: string | null): Viewer {
  return {
    role: state.role,
    online: state.store.capabilities.auth,
    verifying: state.projects.find((p) => p.id === projectId)?.workflow === "pii_verify"
  };
}

function showAddress(state: AppState, replace = false): void {
  if (typeof window === "undefined") return;
  const next = addressOf(state.route, state.activeProjectId);
  if (window.location.hash === next) return;
  window.history[replace ? "replaceState" : "pushState"](null, "", next);
}

export const useAppStore = create<AppState>((set, get) => ({
  // Replaced in hydrate(); nothing reads or writes data before `ready`.
  store: createServerStore({ baseUrl: "" }),
  apiBaseUrl: "",
  authState: null,
  serverDown: false,
  emailSignIn: false,
  welcome: null,
  locale: detectInitialLocale(
    readStorage(LANG_KEY),
    typeof navigator !== "undefined" ? navigator.language : "id"
  ),
  theme: readTheme(),
  labelMode: readLabelMode(),
  role: "organizer",
  actorId: "local-user-1",
  actorName: "Anonim",
  route: "projects",
  tourCompleted: readStorage(TOUR_KEY) === "1",
  workspace: null,
  projects: [],
  activeProjectId: null,
  templates: loadTemplates(),
  items: [],
  itemTotal: 0,
  overview: null,
  reviewAfter: 0,
  reviewNext: null,
  submittedItemIds: [],
  revisions: [],
  decisions: [],
  threads: [],
  labelSets: [],
  guidelines: [],
  sampleFieldRevisions: [],
  recipes: [],
  quarantineRows: [],
  members: [],
  ready: false,
  opening: false,
  openFailed: false,

  setLocale(locale) {
    writeStorage(LANG_KEY, locale);
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
    set({ locale });
  },

  setTheme(theme) {
    applyTheme(theme);
    set({ theme });
  },

  setLabelMode(labelMode) {
    saveLabelMode(labelMode);
    set({ labelMode });
  },

  setRole(role) {
    set({ role });
  },

  setActorName(actorName) {
    const trimmed = actorName.trim() || "Anonim";
    const id = `local-${trimmed.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    set({ actorName: trimmed, actorId: id });
  },

  setRoute(wanted) {
    const route = isProjectRoute(wanted) && !get().activeProjectId ? "projects" : wanted;
    if (isLobby(route)) {
      turn += 1;
      set({ ...NO_PROJECT, route, opening: false, openFailed: false });
    } else {
      set({ route });
    }
    showAddress(get());
  },

  async openProject(projectId, wanted, replace = false) {
    const who = viewer(get(), projectId);
    const route = wanted && mayOpen(wanted, who) ? wanted : startRoute(who);
    set({ opening: true, openFailed: false });
    try {
      if (!(await get().selectProject(projectId))) return;
      set({ route, opening: false });
    } catch {
      set({ ...NO_PROJECT, route: "projects", opening: false, openFailed: true });
    }
    showAddress(get(), replace);
  },

  async followAddress() {
    const { projects, activeProjectId, store, role } = get();
    const asked = readAddress(window.location.hash);
    if (asked?.projectId && projects.some((p) => p.id === asked.projectId)) {
      if (asked.projectId !== activeProjectId) return get().openProject(asked.projectId, asked.route, true);
      const who = viewer(get(), activeProjectId);
      turn += 1;
      set({ route: mayOpen(asked.route, who) ? asked.route : startRoute(who), opening: false });
      return showAddress(get(), true);
    }
    const current = projects.filter((p) => !p.archivedAt);
    if (asked && !asked.projectId && mayOpen(asked.route, viewer(get(), null))) {
      get().setRoute(asked.route);
    } else if (!isManager(role) && current.length === 1) {
      await get().openProject(current[0]!.id, undefined, true);
    } else {
      set({ ...NO_PROJECT, route: !store.capabilities.auth && projects.length === 0 ? "new-project" : "projects" });
      showAddress(get(), true);
    }
  },

  async updateProject(patch) {
    const { store, activeProjectId, projects } = get();
    const project = projects.find((p) => p.id === activeProjectId);
    if (!project) return;
    const updated = { ...project, ...patch };
    await store.putProject(updated);
    set({ projects: get().projects.map((p) => (p.id === updated.id ? updated : p)) });
  },

  completeTour() {
    writeStorage(TOUR_KEY, "1");
    set({ tourCompleted: true });
  },

  resetTour() {
    writeStorage(TOUR_KEY, "0");
    set({ tourCompleted: false });
    get().setRoute("tour");
  },

  people: [],
  async loadPeople() {
    const { apiBaseUrl, activeProjectId, role, store } = get();
    if (!store.capabilities.auth || !activeProjectId || !["admin", "organizer"].includes(role)) return;
    const res = await createAuthClient(apiBaseUrl).listPeople(activeProjectId);
    if (res.ok && get().activeProjectId === activeProjectId) set({ people: res.data.people });
  },

  async refreshAuth(early) {
    const { apiBaseUrl } = get();
    const client = createAuthClient(apiBaseUrl);
    const signOut = (authState: AuthMeResponse) => {
      turn += 1;
      // The next person on this device starts in their own place. An expired session keeps the address instead.
      if (get().authState?.authenticated) window.history.replaceState(null, "", window.location.pathname);
      set({ ...SIGNED_OUT, authState });
    };
    const meRes = early ?? (await client.me());
    if (!meRes.ok) {
      if (meRes.status >= 500) set({ serverDown: true, ready: true });
      else signOut({ authenticated: false });
      return;
    }
    const me = meRes.data;
    if (me.authenticated && me.user) {
      set({
        authState: me,
        actorId: me.user.id,
        actorName: me.user.displayName ?? me.user.username ?? me.user.email ?? me.user.id,
        role: me.user.role,
        // Until the project is known the menu would be the wrong one, so keep the loading screen up.
        ...(!me.session?.requiresTotp && get().projects.length === 0 ? { ready: false } : {})
      });
      if (!me.session?.requiresTotp) {
        try {
          const { store } = get();
          const workspaces = await store.listWorkspaces();
          let ws = workspaces[0] ?? null;
          if (!ws && (me.user.role === "admin" || me.user.role === "organizer")) {
            ws = { id: createId(), name: "Sorot Server", createdAt: new Date().toISOString() };
            await store.putWorkspace(ws);
          }
          const projects = await store.listProjects(ws?.id);
          // Keep /undang until the invite is accepted. An existing session still needs the join form.
          if (/^\/(masuk|setup-admin|reset)/.test(window.location.pathname)) window.history.replaceState(null, "", "/");
          set({ workspace: ws, projects });
          // An invite link lives in the hash. Following the app address would replace that token before the join form reads it.
          if (!window.location.pathname.startsWith("/undang")) await get().followAddress();
          set({ ready: true });
        } catch {
          // Never leave someone on the loading screen: say the server failed and offer another try.
          set({ serverDown: true, ready: true });
        }
        return;
      }
      set({ ready: true });
      return;
    }
    signOut(me);
  },

  async hydrate() {
    // Back, Forward, and an address typed by hand.
    const onAddress = () => {
      const { ready, authState, store } = get();
      if (window.location.pathname.startsWith("/undang")) return;
      if (ready && (!store.capabilities.auth || authState?.authenticated)) void get().followAddress();
    };
    window.addEventListener("popstate", onAddress);
    window.addEventListener("hashchange", onAddress);
    // Auto-detect Sorot server when hosted behind apps/server or configured via VITE_SOROT_API_URL
    if (typeof window !== "undefined") {
      const configured = (import.meta.env.VITE_SOROT_API_URL as string | undefined) ?? "";
      const baseUrl = configured.replace(/\/$/, "");
      try {
        const client = createAuthClient(baseUrl);
        // Asked together: waiting for one before the other costs a slow phone a whole round trip.
        const early = client.me().catch(() => undefined);
        const h = await client.health();
        if (h.ok && h.data && h.data.ok === true && typeof h.data.dialect === "string") {
          const serverStore = createServerStore({ baseUrl });
          writeStorage(SERVER_KEY, "1");
          set({
            store: serverStore,
            apiBaseUrl: baseUrl,
            welcome: h.data.welcome ?? null,
            emailSignIn: h.data.authProviders?.some((p) => p.id === "email" && p.available) ?? false
          });
          if (window.location.pathname.startsWith("/undang")) {
            const invite = /#token=([^&]+)/.exec(window.location.hash);
            if (invite?.[1]) sessionStorage.setItem("sorot-invite-token", decodeURIComponent(invite[1]));
          }
          // Sign-in links are handled first. An invite keeps the current session so an existing account can join.
          if (window.location.hash.startsWith("#token=") && !window.location.pathname.startsWith("/undang")) {
            set({ ...SIGNED_OUT, authState: { authenticated: false } });
            return;
          }
          await get().refreshAuth(await early);
          return;
        }
        if (h.status >= 500 || readStorage(SERVER_KEY)) {
          set({ serverDown: true, ready: true });
          return;
        }
      } catch {
        // Offline or static hosting — fall through to browser-only IndexedDB mode, unless this site has a server
        if (readStorage(SERVER_KEY)) {
          set({ serverDown: true, ready: true });
          return;
        }
      }
    }

    const { createBrowserStore } = await import("@sorot/store-browser");
    const store = createBrowserStore("sorot-web-db");
    set({ store });
    const workspaces = await store.listWorkspaces();
    let ws = workspaces[0] ?? null;
    if (!ws) {
      ws = { id: createId(), name: "Sorot Local", createdAt: new Date().toISOString() };
      await store.putWorkspace(ws);
    }
    const projects = await store.listProjects(ws.id);
    set({ workspace: ws, projects });
    await get().followAddress();
    set({ ready: true });
  },

  async selectProject(projectId) {
    turn += 1;
    const mine = turn;
    const { store, projects, templates } = get();
    const project = projects.find((p) => p.id === projectId) ?? (await store.getProject(projectId));
    if (project?.template !== undefined) {
      const checked = validateTemplate(project.template);
      if (checked.ok) set({ templates: { ...templates, [projectId]: checked.value } });
    }
    if (project?.workflow === "pii_verify") {
      // Too many rows to load at once: the verification screens page through the server instead.
      const [labelSets, guidelines, members] = await Promise.all([
        store.listLabelSetVersions(projectId),
        store.listGuidelineVersions(projectId),
        store.listMembers(projectId)
      ]);
      if (mine !== turn) return false;
      set({
        ...NO_PROJECT, activeProjectId: projectId, labelSets, guidelines, members
      });
      return true;
    }
    const online = store.capabilities.auth;
    // Quarantine is an upload tool. Annotators and reviewers cannot read it, and a 403 would stop the project from opening.
    const manager = ["admin", "organizer"].includes(get().role);
    const [threads, labelSets, guidelines, sampleFieldRevisions, recipes, quarantineRows, members] = await Promise.all([
      store.listThreads(projectId),
      store.listLabelSetVersions(projectId),
      store.listGuidelineVersions(projectId),
      store.listSampleFieldRevisions(projectId),
      store.listImportRecipes(projectId),
      manager ? store.listQuarantineRows(projectId) : Promise.resolve([]),
      store.listMembers(projectId)
    ]);
    itemScope = "rows";
    let items: Item[] = [];
    let revisions: AnnotationRevision[] = [];
    let decisions: Decision[] = [];
    let itemTotal = 0;
    let overview: AppState["overview"] = null;
    let submittedItemIds: string[] = [];
    if (!online) {
      [items, revisions, decisions] = await Promise.all([store.listItems(projectId), store.listRevisions(projectId), store.listDecisions(projectId)]);
      itemTotal = items.length;
    } else if (get().role === "annotator") {
      const queue = await fetch(`${get().apiBaseUrl}/api/projects/${projectId}/label-next`, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ claim: true })
      });
      if (!queue.ok) throw new Error("queue");
      const body = (await queue.json()) as { items: Item[]; revisions: AnnotationRevision[] };
      items = body.items;
      revisions = body.revisions;
      itemTotal = items.length;
      const submitted = await fetch(`${get().apiBaseUrl}/api/projects/${projectId}/submitted-ids`, { credentials: "include" });
      if (submitted.ok) submittedItemIds = ((await submitted.json()) as { itemIds: string[] }).itemIds;
    } else {
      const [pageRes, overviewRes] = await Promise.all([
        fetch(`${get().apiBaseUrl}/api/store/projects/${projectId}/item-page?limit=50`, { credentials: "include" }),
        fetch(`${get().apiBaseUrl}/api/projects/${projectId}/overview`, { credentials: "include" })
      ]);
      if (!pageRes.ok || !overviewRes.ok) throw new Error("page");
      const page = (await pageRes.json()) as { items: Item[]; revisions: AnnotationRevision[]; decisions: Decision[]; total: number };
      overview = (await overviewRes.json()) as AppState["overview"];
      items = page.items;
      revisions = page.revisions;
      decisions = page.decisions;
      itemTotal = page.total;
    }
    if (mine !== turn) return false;
    set({
      ...(get().activeProjectId === projectId ? {} : NO_PROJECT),
      activeProjectId: projectId,
      items,
      itemTotal,
      overview,
      submittedItemIds,
      revisions,
      decisions,
      threads,
      labelSets,
      guidelines,
      sampleFieldRevisions,
      recipes,
      quarantineRows,
      members
    });
    return true;
  },

  async createProject(input) {
    const { store, workspace, actorName, templates } = get();
    const now = new Date().toISOString();
    const ws = workspace ?? { id: createId(), name: "Sorot Local", createdAt: now };
    if (!workspace) await store.putWorkspace(ws);

    const tpl = instantiateTemplate(input.templateId, input.templateLocale);
    const project: Project = {
      id: createId(),
      workspaceId: ws.id,
      name: input.name.trim() || tpl.name,
      description: input.description.trim() || tpl.description,
      locale: input.templateLocale,
      blindMode: input.blindMode,
      annotatorsPerItem: input.perItem,
      activeLabelSetVersion: 1,
      activeGuidelineVersion: 1,
      templateVersion: 1,
      template: tpl,
      createdAt: now,
      archivedAt: null
    };
    await store.putProject(project);

    const nextTemplates = { ...templates, [project.id]: tpl };
    writeStorage(TPL_KEY, JSON.stringify(nextTemplates));

    // Seed initial LabelSetVersion from template options
    const firstAns = tpl.answers[0];
    const palette = ["#B8F28A", "#7FD0FF", "#FF9DB8", "#FFB057", "#FFE94D"];
    const labels: Label[] = (firstAns?.options ?? []).map((opt, idx) =>
      typeof opt === "string"
        ? {
            id: opt,
            name: opt,
            meaning: "",
            color: palette[idx % palette.length]!,
            key: idx < 9 ? String(idx + 1) : null,
            order: idx,
            archived: false
          }
        : {
            id: opt.id,
            name: opt.name,
            meaning: opt.meaning ?? "",
            color: opt.color ?? palette[idx % palette.length]!,
            key: idx < 9 ? String(idx + 1) : null,
            order: idx,
            archived: false
          }
    );
    await store.putLabelSetVersion({
      id: createId(),
      projectId: project.id,
      version: 1,
      labels,
      sampleFields: !input.loadSamples ? [] : [
        {
          id: "fakultas",
          name: input.templateLocale === "id" ? "Fakultas" : "Faculty",
          meaning: "",
          kind: "one",
          options: [
            { id: "FILKOM", name: "FILKOM", archived: false },
            { id: "FMIPA", name: "FMIPA", archived: false },
            { id: "FEB", name: "FEB", archived: false }
          ],
          filledBy: "dataset",
          required: false,
          visibleToAnnotator: true,
          inAgreement: false,
          order: 0,
          archived: false
        }
      ],
      createdAt: now
    });

    await store.putGuidelineVersion({
      id: createId(),
      projectId: project.id,
      version: 1,
      markdown: tpl.guideline,
      createdAt: now
    });

    await store.putMember({
      id: createId(),
      workspaceId: ws.id,
      projectId: project.id,
      displayName: actorName,
      email: null,
      role: "organizer",
      active: true,
      createdAt: now
    });

    const mediaSample = tpl.content.some((c) => ["image", "audio", "video", "pdf", "volume", "signal", "cloud"].includes(c));
    if (input.loadSamples && !mediaSample) {
      const sampleItems: Item[] = DEFAULT_SAMPLES_ID.map((text, idx) => ({
        id: createId(),
        projectId: project.id,
        externalId: `sample-${idx + 1}`,
        content: {
          text,
          text_b: idx % 2 === 0 ? "Layanan akademik perlu ditingkatkan segera." : "Mahasiswa puas dengan layanan ini.",
          question: "Apa masalah atau hal utama yang dibahas?",
          instruction: "Ringkas kalimat ini dalam satu frasa singkat.",
          responses: [
            "Layanan berjalan sangat baik tanpa kendala.",
            "Perlu perbaikan pada bagian yang dikeluhkan."
          ],
          messages: [
            { role: "user", text },
            { role: "assistant", text: "Terima kasih atas masukannya. Kami catat untuk ditindaklanjuti." }
          ]
        },
        hash: makeHash(text),
        batch: "sample",
        group: null,
        page: null,
        sourceRef: null,
        datasetTags: { fakultas: idx % 3 === 0 ? "FILKOM" : idx % 3 === 1 ? "FMIPA" : "FEB" },
        inAgreementSet: true,
        createdAt: now
      }));
      await store.putItems(sampleItems);
    }

    const projects = await store.listProjects(ws.id);
    set({ workspace: ws, projects, templates: nextTemplates });
    return project;
  },

  async appendItems(newItems, newQuarantine = [], recipe) {
    const { store, activeProjectId } = get();
    const projectId = newItems[0]?.projectId ?? activeProjectId;
    if (!projectId) return;
    await store.putItems(newItems);
    if (newQuarantine.length > 0) await store.putQuarantineRows(newQuarantine);
    if (recipe) await store.putImportRecipe(recipe);
    await get().selectProject(projectId);
  },

  async appendRevision(rev) {
    const { store } = get();
    await store.appendRevision(rev);
    if (get().activeProjectId !== rev.projectId) return;
    const revisions = await store.listRevisions(rev.projectId, rev.itemId);
    if (get().activeProjectId === rev.projectId) {
      set((now) => ({ revisions: [...now.revisions.filter((r) => r.itemId !== rev.itemId), ...revisions] }));
    }
  },

  async appendDecision(dec) {
    const { store, activeProjectId } = get();
    if (!activeProjectId) return;
    await store.appendDecision(dec);
    const decisions = await store.listDecisions(activeProjectId);
    if (get().activeProjectId === activeProjectId) set({ decisions });
  },

  async loadFullProject() {
    const { store, activeProjectId, apiBaseUrl, items, itemTotal } = get();
    if (!store.capabilities.auth || !activeProjectId || items.length >= itemTotal) return;
    itemScope = "rows";
    const collected: Item[] = [];
    const collectedRevs: AnnotationRevision[] = [];
    const collectedDecs: Decision[] = [];
    let after = 0;
    for (let i = 0; i < 500; i += 1) {
      const pageRes = await fetch(`${apiBaseUrl}/api/store/projects/${activeProjectId}/item-page?limit=50&after=${after}`, { credentials: "include" });
      if (!pageRes.ok || get().activeProjectId !== activeProjectId) return;
      const page = (await pageRes.json()) as { items: Item[]; revisions: AnnotationRevision[]; decisions: Decision[]; next: number | null; total: number };
      collected.push(...page.items);
      collectedRevs.push(...page.revisions);
      collectedDecs.push(...page.decisions);
      if (page.next == null) {
        set({ items: collected, revisions: collectedRevs, decisions: collectedDecs, itemTotal: page.total });
        return;
      }
      after = page.next;
    }
  },

  async loadFeedRows() {
    const { store, activeProjectId, apiBaseUrl } = get();
    if (!store.capabilities.auth || !activeProjectId) return;
    const mine = ++pageTurn;
    itemScope = "rows";
    const res = await fetch(`${apiBaseUrl}/api/store/projects/${activeProjectId}/item-page?limit=50`, { credentials: "include" });
    if (!res.ok || mine !== pageTurn || get().activeProjectId !== activeProjectId) return;
    const page = (await res.json()) as { items: Item[]; revisions: AnnotationRevision[]; decisions: Decision[]; total: number };
    set({ items: page.items, revisions: page.revisions, decisions: page.decisions, itemTotal: page.total });
  },

  async loadReviewPage(after = 0) {
    const { store, activeProjectId, apiBaseUrl } = get();
    if (!store.capabilities.auth || !activeProjectId) return;
    const mine = ++pageTurn;
    itemScope = "review";
    const res = await fetch(`${apiBaseUrl}/api/store/projects/${activeProjectId}/item-page?limit=50&state=decision&after=${after}`, { credentials: "include" });
    if (!res.ok || mine !== pageTurn || get().activeProjectId !== activeProjectId) return;
    const page = (await res.json()) as { items: Item[]; revisions: AnnotationRevision[]; decisions: Decision[]; next: number | null };
    set({
      items: page.items,
      revisions: page.revisions,
      decisions: page.decisions,
      reviewAfter: after,
      reviewNext: page.next
    });
  },

  async claimNextBatch() {
    const { store, activeProjectId, apiBaseUrl } = get();
    if (!store.capabilities.auth || !activeProjectId || get().role !== "annotator") return;
    const queue = await fetch(`${apiBaseUrl}/api/projects/${activeProjectId}/label-next`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ claim: true })
    });
    if (!queue.ok || get().activeProjectId !== activeProjectId) return;
    const body = (await queue.json()) as { items: Item[]; revisions: AnnotationRevision[] };
    const submitted = await fetch(`${apiBaseUrl}/api/projects/${activeProjectId}/submitted-ids`, { credentials: "include" });
    const submittedItemIds = submitted.ok ? ((await submitted.json()) as { itemIds: string[] }).itemIds : get().submittedItemIds;
    set({ items: body.items, revisions: body.revisions, itemTotal: body.items.length, submittedItemIds });
  },

  async refreshActivity() {
    const { store, activeProjectId: projectId, revisions, decisions } = get();
    if (!projectId) return;
    // Times come from each person's device, so look back an hour past the newest one known.
    const newest = [...revisions, ...decisions].reduce((max, r) => (r.createdAt > max ? r.createdAt : max), "");
    const since = newest ? new Date(Date.parse(newest) - 3_600_000).toISOString() : undefined;
    const loaded = await Promise.all([
      store.listRevisions(projectId, undefined, since),
      store.listDecisions(projectId, undefined, since),
      store.listThreads(projectId)
    ]).catch(() => null);
    if (!loaded || get().activeProjectId !== projectId) return;
    const added = <T extends { id: string }>(known: T[], next: T[]) => {
      const ids = new Set(known.map((x) => x.id));
      const fresh = next.filter((x) => !ids.has(x.id));
      return fresh.length > 0 ? [...known, ...fresh] : known;
    };
    const state = (threads: Thread[]) => threads.map((th) => `${th.id}${th.comments.length}${th.doneAt ?? ""}${th.rule ? th.rule.version : "-"}`).sort().join();
    const comments = (threads: Thread[]) => threads.reduce((n, th) => n + th.comments.length, 0);
    set((now) => ({
      revisions: added(now.revisions, loaded[0]),
      decisions: added(now.decisions, loaded[1]),
      threads: state(loaded[2]) !== state(now.threads) && comments(loaded[2]) >= comments(now.threads) ? loaded[2] : now.threads
    }));
    // The feed builds each event from its row. A new answer can land on a row this page has not loaded.
    if (store.capabilities.auth && !reviewing()) {
      const known = new Set(get().items.map((item) => item.id));
      const missing = [...new Set(loaded[0].map((rev) => rev.itemId))].filter((id) => !known.has(id)).slice(0, 100);
      const fetched: Item[] = [];
      for (const id of missing) {
        const res = await fetch(`${get().apiBaseUrl}/api/store/items/${id}`, { credentials: "include" }).catch(() => null);
        if (!res?.ok) continue;
        const item = (await res.json()) as Item | null;
        if (item?.id) fetched.push(item);
      }
      if (fetched.length > 0 && get().activeProjectId === projectId && !reviewing()) {
        set((now) => ({ items: [...now.items, ...fetched.filter((item) => !now.items.some((have) => have.id === item.id))] }));
      }
    }
    // Someone who joined after this page was opened has no name here yet.
    const named = new Set([...get().people.map((p) => p.id), ...get().members.map((m) => m.userId), get().actorId]);
    if (store.capabilities.auth && get().revisions.some((r) => !named.has(r.actorId))) {
      const members = await store.listMembers(projectId).catch(() => null);
      if (members && get().activeProjectId === projectId) set({ members });
      await get().loadPeople();
    }
    if (store.capabilities.auth && get().role !== "annotator") {
      const res = await fetch(`${get().apiBaseUrl}/api/projects/${projectId}/overview`, { credentials: "include" }).catch(() => null);
      if (res?.ok && get().activeProjectId === projectId) {
        const overview = (await res.json()) as AppState["overview"] & { revisions?: AnnotationRevision[]; decisions?: Decision[] };
        if (overview) {
          set({
            overview: {
              total: overview.total,
              answered: overview.answered,
              open: overview.open,
              partial: overview.partial,
              decision: overview.decision,
              done: overview.done,
              ...(overview.labels ? { labels: overview.labels } : {}),
              ...(overview.people ? { people: overview.people } : {}),
              ...(overview.days ? { days: overview.days } : {})
            }
          });
        }
      }
    }
  },

  async loadThreads() {
    const { store, activeProjectId } = get();
    if (!activeProjectId) return;
    const threads = await store.listThreads(activeProjectId);
    if (get().activeProjectId === activeProjectId) set({ threads });
  },

  async addComment({ itemId, threadId, segment = null, kind, body }) {
    const { store, activeProjectId, actorId } = get();
    if (!activeProjectId || !body.trim()) return;
    const known = threadId ? (await store.listThreads(activeProjectId)).find((th) => th.id === threadId) : undefined;
    const now = new Date().toISOString();
    const id = known?.id ?? createId();
    const thread: Thread = known ?? { id, projectId: activeProjectId, itemId, segment, comments: [], createdAt: now };
    const comment = { id: createId(), threadId: id, authorId: actorId, kind, body: body.trim(), createdAt: now };
    // An answer means the talk goes on, so a finished thread opens again.
    await store.putThread({ ...thread, comments: [...thread.comments, comment], doneAt: null });
    await get().loadThreads();
  },

  async changeThread(threadId, change) {
    const { store, activeProjectId } = get();
    if (!activeProjectId) return;
    const known = (await store.listThreads(activeProjectId)).find((th) => th.id === threadId);
    if (known) await store.putThread({ ...known, ...change });
    await get().loadThreads();
  },

  async publishRules(rules) {
    const { activeProjectId } = get();
    if (!activeProjectId || rules.length === 0) return;
    const last = (await get().store.listGuidelineVersions(activeProjectId)).at(-1);
    const added = rules.map((r) => `- ${r.text.trim().replace(/\s*\n\s*/g, " ")}`).join("\n");
    await get().saveNewGuideline(`${last?.markdown ?? ""}\n\n${added}`.trim(), last?.version ?? 0);
    const version = (last?.version ?? 0) + 1;
    for (const r of rules) await get().changeThread(r.threadId, { rule: { version } });
  },

  async saveField(field) {
    const latest = get().labelSets.at(-1);
    const fields = latest?.sampleFields ?? [];
    const known = fields.some((f) => f.id === field.id);
    const sampleFields = known ? fields.map((f) => (f.id === field.id ? field : f)) : [...fields, { ...field, order: fields.length }];
    await get().saveNewLabelSet(latest?.labels ?? [], sampleFields);
  },

  async saveFormulas(change) {
    const { store, activeProjectId } = get();
    if (!activeProjectId) return;
    const now = (await store.getProject(activeProjectId)) ?? get().projects.find((p) => p.id === activeProjectId);
    if (!now) return;
    const next = { ...now, formulas: change(now.formulas ?? []) };
    await store.putProject(next);
    set((s) => ({ projects: s.projects.map((p) => (p.id === next.id ? next : p)) }));
  },

  async saveThread(thread) {
    const { store, activeProjectId } = get();
    if (!activeProjectId) return;
    await store.putThread(thread);
    const threads = await store.listThreads(activeProjectId);
    if (get().activeProjectId === activeProjectId) set({ threads });
  },

  async saveNewLabelSet(labels, sampleFields) {
    const { store, activeProjectId, labelSets, projects } = get();
    if (!activeProjectId) return;
    const nextVersion = (labelSets[labelSets.length - 1]?.version ?? 0) + 1;
    await store.putLabelSetVersion({
      id: createId(),
      projectId: activeProjectId,
      version: nextVersion,
      labels,
      sampleFields,
      createdAt: new Date().toISOString()
    });
    const proj = projects.find((p) => p.id === activeProjectId);
    if (proj) {
      const updated = { ...proj, activeLabelSetVersion: nextVersion };
      await store.putProject(updated);
      set({
        projects: projects.map((p) => (p.id === activeProjectId ? updated : p))
      });
    }
    const labelSetsNow = await store.listLabelSetVersions(activeProjectId);
    if (get().activeProjectId === activeProjectId) set({ labelSets: labelSetsNow });
  },

  async saveNewGuideline(markdown, basedOn) {
    const { store, activeProjectId, guidelines, projects } = get();
    if (!activeProjectId) return;
    const last = (await store.listGuidelineVersions(activeProjectId)).at(-1)?.version ?? guidelines[guidelines.length - 1]?.version ?? 0;
    if (basedOn !== undefined && last !== basedOn) throw new Error("changed_elsewhere");
    const nextVersion = last + 1;
    await store.putGuidelineVersion({
      id: createId(),
      projectId: activeProjectId,
      version: nextVersion,
      markdown,
      createdAt: new Date().toISOString()
    });
    const proj = projects.find((p) => p.id === activeProjectId);
    if (proj) {
      const updated = { ...proj, activeGuidelineVersion: nextVersion };
      await store.putProject(updated);
      set({
        projects: projects.map((p) => (p.id === activeProjectId ? updated : p))
      });
    }
    const guidelinesNow = await store.listGuidelineVersions(activeProjectId);
    if (get().activeProjectId === activeProjectId) set({ guidelines: guidelinesNow });
  },

  async saveTemplate(tpl) {
    const { store, projects, activeProjectId, templates } = get();
    if (!activeProjectId) return;
    const proj = projects.find((p) => p.id === activeProjectId);
    if (proj) {
      const updated = { ...proj, template: tpl };
      await store.putProject(updated);
      set({ projects: projects.map((p) => (p.id === activeProjectId ? updated : p)) });
    }
    const next = { ...templates, [activeProjectId]: tpl };
    writeStorage(TPL_KEY, JSON.stringify(next));
    set({ templates: next });
  },

  async appendSampleFieldRevision(rev) {
    const { store, activeProjectId } = get();
    if (!activeProjectId) return;
    await store.appendSampleFieldRevision(rev);
    const sampleFieldRevisionsNow = await store.listSampleFieldRevisions(activeProjectId);
    if (get().activeProjectId === activeProjectId) set({ sampleFieldRevisions: sampleFieldRevisionsNow });
  },

  async mergeBundleData(data) {
    const { store, activeProjectId, items, revisions } = get();
    if (!activeProjectId) return { addedItems: 0, addedRevisions: 0 };

    // Labels and tags the file uses but this project lacks; without them its answers could not be read.
    const theirs = data.labelSetVersions?.at(-1);
    const ours = (await store.listLabelSetVersions(activeProjectId)).at(-1);
    const missing = <T extends { id: string }>(from: T[] = [], known: T[] = []) => from.filter((x) => !known.some((k) => k.id === x.id));
    if (missing(theirs?.labels, ours?.labels).length + missing(theirs?.sampleFields, ours?.sampleFields).length > 0) {
      await get().saveNewLabelSet(
        [...(ours?.labels ?? []), ...missing(theirs?.labels, ours?.labels)],
        [...(ours?.sampleFields ?? []), ...missing(theirs?.sampleFields, ours?.sampleFields)]
      );
    }

    const existingItemIds = new Set(items.map((i) => i.id));
    const existingRevIds = new Set(revisions.map((r) => r.id));

    const newItems = data.items
      .filter((i) => !existingItemIds.has(i.id))
      .map((i) => ({ ...i, projectId: activeProjectId }));
    if (newItems.length > 0) await store.putItems(newItems);

    let addedRevisions = 0;
    for (const r of data.revisions) {
      if (existingRevIds.has(r.id)) continue;
      await store.appendRevision({ ...r, projectId: activeProjectId });
      addedRevisions += 1;
    }

    for (const d of data.decisions) {
      try {
        await store.appendDecision({ ...d, projectId: activeProjectId });
      } catch {
        // Ignore duplicate or self-review conflict during import merge
      }
    }

    const knownThreads = new Map((await store.listThreads(activeProjectId)).map((th) => [th.id, th]));
    for (const t of data.threads) {
      // Keep what was said here as well as what the file adds.
      const known = knownThreads.get(t.id);
      const ids = new Set(known?.comments.map((m) => m.id));
      const comments = [...(known?.comments ?? []), ...t.comments.filter((m) => !ids.has(m.id))].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      await store.putThread({ ...t, ...known, comments, projectId: activeProjectId });
    }

    await get().selectProject(activeProjectId);
    return { addedItems: newItems.length, addedRevisions };
  }
}));

export function useIsVerifyProject(): boolean {
  return useAppStore(
    (s) => s.store.capabilities.auth && s.projects.find((p) => p.id === s.activeProjectId)?.workflow === "pii_verify"
  );
}
