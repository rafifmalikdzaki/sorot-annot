import { Dexie, type Table } from "dexie";
import type {
  AnnotationRevision,
  Assignment,
  Decision,
  GuidelineVersion,
  ImportRecipe,
  Item,
  LabelSetVersion,
  Member,
  OutboxEntry,
  Project,
  QuarantineRow,
  SampleFieldRevision,
  Thread,
  Workspace
} from "@sorot/core";

export class SorotBrowserDb extends Dexie {
  workspaces!: Table<Workspace, string>;
  projects!: Table<Project, string>;
  members!: Table<Member, string>;
  labelSetVersions!: Table<LabelSetVersion, string>;
  guidelineVersions!: Table<GuidelineVersion, string>;
  items!: Table<Item, string>;
  assignments!: Table<Assignment, string>;
  revisions!: Table<AnnotationRevision, string>;
  decisions!: Table<Decision, string>;
  sampleFieldRevisions!: Table<SampleFieldRevision, string>;
  threads!: Table<Thread, string>;
  importRecipes!: Table<ImportRecipe, string>;
  quarantineRows!: Table<QuarantineRow, string>;
  outbox!: Table<OutboxEntry, string>;

  constructor(name = "sorot-browser-db") {
    super(name);
    this.version(1).stores({
      workspaces: "id",
      projects: "id, workspaceId",
      members: "id, workspaceId, projectId",
      labelSetVersions: "id, projectId, version",
      guidelineVersions: "id, projectId, version",
      items: "id, projectId, batch, externalId",
      assignments: "id, projectId, itemId, annotatorId",
      revisions: "id, projectId, itemId, actorId, [projectId+itemId], createdAt",
      decisions: "id, projectId, itemId, reviewerId, [projectId+itemId], createdAt",
      sampleFieldRevisions: "id, projectId, itemId, fieldId, createdAt",
      threads: "id, projectId, itemId",
      importRecipes: "id, projectId, version",
      quarantineRows: "id, projectId, resolved",
      outbox: "id, projectId, createdAt"
    });
  }
}
