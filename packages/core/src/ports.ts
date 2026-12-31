import type {
  AnnotationRevision,
  Assignment,
  Decision,
  GuidelineVersion,
  ImportRecipe,
  Item,
  LabelSetVersion,
  Member,
  Project,
  QuarantineRow,
  SampleFieldRevision,
  Thread,
  Workspace
} from "./domain.js";

export interface Capabilities {
  readonly auth: boolean;
  readonly serverEnforcedBlindMode: boolean;
  readonly offlineOnly: boolean;
  readonly supportsSync: boolean;
  readonly supportsMediaProxy: boolean;
  readonly supportsWebhooks: boolean;
  readonly supportsAgentApi: boolean;
}

export interface OutboxEntry {
  readonly id: string;
  readonly projectId: string;
  readonly kind: "revision" | "decision" | "comment" | "sample_field_revision";
  readonly entityId: string;
  readonly payload: unknown;
  readonly createdAt: string;
  readonly attempts: number;
}

export class RevisionConflictError extends Error {
  readonly itemId: string;
  readonly expectedParentId: string | null;
  readonly latestRevision: AnnotationRevision;

  constructor(
    itemId: string,
    expectedParentId: string | null,
    latestRevision: AnnotationRevision
  ) {
    super(
      `Revision conflict on item ${itemId}: expected parent ${expectedParentId ?? "null"}, latest is ${latestRevision.id}`
    );
    this.name = "RevisionConflictError";
    this.itemId = itemId;
    this.expectedParentId = expectedParentId;
    this.latestRevision = latestRevision;
  }
}

export class SelfReviewError extends Error {
  readonly itemId: string;
  readonly reviewerId: string;

  constructor(itemId: string, reviewerId: string) {
    super(`Reviewer ${reviewerId} cannot decide item ${itemId} that they annotated`);
    this.name = "SelfReviewError";
    this.itemId = itemId;
    this.reviewerId = reviewerId;
  }
}

export interface StorePort {
  readonly capabilities: Capabilities;

  // Workspaces & Projects
  putWorkspace(workspace: Workspace): Promise<void>;
  getWorkspace(id: string): Promise<Workspace | null>;
  listWorkspaces(): Promise<Workspace[]>;

  putProject(project: Project): Promise<void>;
  getProject(id: string): Promise<Project | null>;
  listProjects(workspaceId?: string): Promise<Project[]>;

  // Members
  putMember(member: Member): Promise<void>;
  listMembers(projectId: string): Promise<Member[]>;

  // Versioned LabelSets & Guidelines
  putLabelSetVersion(version: LabelSetVersion): Promise<void>;
  listLabelSetVersions(projectId: string): Promise<LabelSetVersion[]>;

  putGuidelineVersion(version: GuidelineVersion): Promise<void>;
  listGuidelineVersions(projectId: string): Promise<GuidelineVersion[]>;

  // Items & Assignments
  putItems(items: readonly Item[]): Promise<void>;
  getItem(id: string): Promise<Item | null>;
  listItems(projectId: string): Promise<Item[]>;

  putAssignment(assignment: Assignment): Promise<void>;
  listAssignments(projectId: string): Promise<Assignment[]>;

  // Append-only AnnotationRevisions
  appendRevision(revision: AnnotationRevision): Promise<void>;
  /** With `since`, only what was created at or after that time. */
  listRevisions(projectId: string, itemId?: string, since?: string): Promise<AnnotationRevision[]>;
  listVisibleRevisions(
    projectId: string,
    itemId: string,
    viewer: { actorId: string; role: Member["role"] }
  ): Promise<AnnotationRevision[]>;

  // Append-only Decisions (enforces self-review prohibition)
  appendDecision(decision: Decision): Promise<void>;
  listDecisions(projectId: string, itemId?: string, since?: string): Promise<Decision[]>;

  // SampleFieldRevisions (append-only organizer tag values)
  appendSampleFieldRevision(rev: SampleFieldRevision): Promise<void>;
  listSampleFieldRevisions(projectId: string, itemId?: string): Promise<SampleFieldRevision[]>;

  // Threads & Comments
  putThread(thread: Thread): Promise<void>;
  listThreads(projectId: string, itemId?: string): Promise<Thread[]>;

  // Import Recipes & Quarantine
  putImportRecipe(recipe: ImportRecipe): Promise<void>;
  listImportRecipes(projectId: string): Promise<ImportRecipe[]>;

  putQuarantineRows(rows: readonly QuarantineRow[]): Promise<void>;
  listQuarantineRows(projectId: string): Promise<QuarantineRow[]>;

  // Outbox for offline sync
  enqueueOutbox(entry: OutboxEntry): Promise<void>;
  listOutbox(): Promise<OutboxEntry[]>;
  ackOutbox(id: string): Promise<void>;

  // Lifecycle
  close(): Promise<void>;
}
