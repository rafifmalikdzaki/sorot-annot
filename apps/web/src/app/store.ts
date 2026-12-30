import { create } from "zustand";
import {
  createId,
  type AnnotationRevision,
  type Decision,
  type GuidelineVersion,
  type ImportRecipe,
  type Item,
  type Label,
  type LabelSetVersion,
  type Member,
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

export type RouteKey =
  | "home"
  | "data"
  | "work"
  | "review"
  | "results"
  | "settings"
  | "learn"
  | "tour"
  | "practice"
  | "account";

export interface AppState {
  store: StorePort;
  apiBaseUrl: string;
  authState: AuthMeResponse | null;
  /** The server answers but cannot work right now; never fall back to browser-only data then. */
  serverDown: boolean;
  emailSignIn: boolean;
  welcome: WelcomeText | null;
  locale: SupportedLocale;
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

  setLocale: (locale: SupportedLocale) => void;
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
  selectProject: (projectId: string) => Promise<void>;
  /** Adds answers, decisions and comments that arrived since the project was loaded. */
  refreshActivity: () => Promise<void>;
  createProject: (input: {
    name: string;
    description: string;
    templateId: BuiltinTemplateId;
    templateLocale: "id" | "en";
    perItem: number;
    blindMode: boolean;
    loadSamples: boolean;
    teammateName?: string;
  }) => Promise<Project>;
  appendItems: (newItems: Item[], newQuarantine?: QuarantineRow[], recipe?: ImportRecipe) => Promise<void>;
  appendRevision: (rev: AnnotationRevision) => Promise<void>;
  appendDecision: (dec: Decision) => Promise<void>;
  saveThread: (thread: Thread) => Promise<void>;
  saveNewLabelSet: (labels: Label[], sampleFields: SampleField[]) => Promise<void>;
  saveNewGuideline: (markdown: string) => Promise<void>;
  saveTemplate: (tpl: ProjectTemplate) => Promise<void>;
  appendSampleFieldRevision: (rev: SampleFieldRevision) => Promise<void>;
  mergeBundleData: (data: {
    items: Item[];
    revisions: AnnotationRevision[];
    decisions: Decision[];
    threads: Thread[];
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

const SIGNED_OUT = {
  people: [],
  projects: [], activeProjectId: null, items: [], revisions: [], decisions: [], threads: [], labelSets: [],
  guidelines: [], sampleFieldRevisions: [], recipes: [], quarantineRows: [], members: [], ready: true
} satisfies Partial<AppState>;

/** Where each role starts: managers on the dashboard, everyone else on their own work. */
function startRoute(role: Role): RouteKey {
  if (role === "admin" || role === "organizer") return "home";
  return role === "annotator" ? "work" : "review";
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
  role: "organizer",
  actorId: "local-user-1",
  actorName: "Anonim",
  route: "home",
  tourCompleted: readStorage(TOUR_KEY) === "1",
  workspace: null,
  projects: [],
  activeProjectId: null,
  templates: loadTemplates(),
  items: [],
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

  setLocale(locale) {
    writeStorage(LANG_KEY, locale);
    if (typeof document !== "undefined") {
      document.documentElement.lang = locale;
    }
    set({ locale });
  },

  setRole(role) {
    set({ role });
  },

  setActorName(actorName) {
    const trimmed = actorName.trim() || "Anonim";
    const id = `local-${trimmed.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    set({ actorName: trimmed, actorId: id });
  },

  setRoute(route) {
    set({ route });
  },

  completeTour() {
    writeStorage(TOUR_KEY, "1");
    set({ tourCompleted: true });
  },

  resetTour() {
    writeStorage(TOUR_KEY, "0");
    set({ tourCompleted: false, route: "tour" });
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
    const meRes = early ?? (await client.me());
    if (!meRes.ok) {
      set(meRes.status >= 500 ? { serverDown: true, ready: true } : { ...SIGNED_OUT, authState: { authenticated: false } });
      return;
    }
    const me = meRes.data;
    if (me.authenticated && me.user) {
      set({
        authState: me,
        actorId: me.user.id,
        actorName: me.user.displayName ?? me.user.username ?? me.user.email ?? me.user.id,
        role: me.user.role
      });
      if (!me.session?.requiresTotp) {
        const { store } = get();
        const workspaces = await store.listWorkspaces();
        let ws = workspaces[0] ?? null;
        if (!ws && (me.user.role === "admin" || me.user.role === "organizer")) {
          ws = { id: createId(), name: "Sorot Server", createdAt: new Date().toISOString() };
          await store.putWorkspace(ws);
        }
        const projects = await store.listProjects(ws?.id);
        if (projects[0]) {
          set({ projects });
          await get().selectProject(projects[0].id);
        }
        if (/^\/(masuk|setup-admin|undang|reset)/.test(window.location.pathname)) window.history.replaceState(null, "", "/");
        set({ workspace: ws, projects, route: startRoute(me.user.role), ready: true });
        return;
      }
      set({ ready: true });
      return;
    }
    set({ ...SIGNED_OUT, authState: me });
  },

  async hydrate() {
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
          // An invite or sign-in link is handled first, even when someone is already signed in here.
          if (window.location.hash.startsWith("#token=")) {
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
    set({ workspace: ws, projects, ready: true });
    if (projects[0]) {
      await get().selectProject(projects[0].id);
    }
  },

  async selectProject(projectId) {
    const { store, projects, templates } = get();
    const project = projects.find((p) => p.id === projectId) ?? (await store.getProject(projectId));
    if (project?.template !== undefined) {
      const checked = validateTemplate(project.template);
      if (checked.ok) set({ templates: { ...templates, [projectId]: checked.value } });
    }
    const [items, revisions, decisions, threads, labelSets, guidelines, sampleFieldRevisions, recipes, quarantineRows, members] =
      await Promise.all([
        store.listItems(projectId),
        store.listRevisions(projectId),
        store.listDecisions(projectId),
        store.listThreads(projectId),
        store.listLabelSetVersions(projectId),
        store.listGuidelineVersions(projectId),
        store.listSampleFieldRevisions(projectId),
        store.listImportRecipes(projectId),
        store.listQuarantineRows(projectId),
        store.listMembers(projectId)
      ]);
    set({
      activeProjectId: projectId,
      items,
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
    const comments = (threads: Thread[]) => threads.reduce((n, th) => n + th.comments.length, 0);
    set((now) => ({
      revisions: added(now.revisions, loaded[0]),
      decisions: added(now.decisions, loaded[1]),
      threads: comments(loaded[2]) > comments(now.threads) ? loaded[2] : now.threads
    }));
    // Someone who joined after this page was opened has no name here yet.
    const named = new Set([...get().people.map((p) => p.id), ...get().members.map((m) => m.userId), get().actorId]);
    if (store.capabilities.auth && get().revisions.some((r) => !named.has(r.actorId))) {
      const members = await store.listMembers(projectId).catch(() => null);
      if (members && get().activeProjectId === projectId) set({ members });
      await get().loadPeople();
    }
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
      sampleFields: [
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

    if (input.teammateName?.trim()) {
      await store.putMember({
        id: createId(),
        workspaceId: ws.id,
        projectId: project.id,
        displayName: input.teammateName.trim(),
        email: null,
        role: "annotator",
        active: true,
        createdAt: now
      });
    }

    if (input.loadSamples) {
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
    await get().selectProject(project.id);
    return project;
  },

  async appendItems(newItems, newQuarantine = [], recipe) {
    const { store, activeProjectId } = get();
    if (!activeProjectId) return;
    await store.putItems(newItems);
    if (newQuarantine.length > 0) await store.putQuarantineRows(newQuarantine);
    if (recipe) await store.putImportRecipe(recipe);
    await get().selectProject(activeProjectId);
  },

  async appendRevision(rev) {
    const { store, activeProjectId } = get();
    if (!activeProjectId) return;
    await store.appendRevision(rev);
    const revisions = await store.listRevisions(activeProjectId);
    set({ revisions });
  },

  async appendDecision(dec) {
    const { store, activeProjectId } = get();
    if (!activeProjectId) return;
    await store.appendDecision(dec);
    const decisions = await store.listDecisions(activeProjectId);
    set({ decisions });
  },

  async saveThread(thread) {
    const { store, activeProjectId } = get();
    if (!activeProjectId) return;
    await store.putThread(thread);
    const threads = await store.listThreads(activeProjectId);
    set({ threads });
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
    set({ labelSets: await store.listLabelSetVersions(activeProjectId) });
  },

  async saveNewGuideline(markdown) {
    const { store, activeProjectId, guidelines, projects } = get();
    if (!activeProjectId) return;
    const nextVersion = (guidelines[guidelines.length - 1]?.version ?? 0) + 1;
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
    set({ guidelines: await store.listGuidelineVersions(activeProjectId) });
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
    set({ sampleFieldRevisions: await store.listSampleFieldRevisions(activeProjectId) });
  },

  async mergeBundleData(data) {
    const { store, activeProjectId, items, revisions } = get();
    if (!activeProjectId) return { addedItems: 0, addedRevisions: 0 };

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

    for (const t of data.threads) {
      await store.putThread({ ...t, projectId: activeProjectId });
    }

    await get().selectProject(activeProjectId);
    return { addedItems: newItems.length, addedRevisions };
  }
}));
