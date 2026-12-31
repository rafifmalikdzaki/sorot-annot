import { createId, type Item, type Project } from "@sorot/core";
import type { DbPort } from "../src/db/port.js";

/** A small invented project, written straight to the database. */
export async function seedProject(db: DbPort, name: string, texts = ["Kantinnya enak."]): Promise<string> {
  const now = new Date().toISOString();
  const project: Project = {
    id: createId(), workspaceId: createId(), name, description: "", locale: "id", blindMode: true, annotatorsPerItem: 2,
    activeLabelSetVersion: 1, activeGuidelineVersion: 1, templateVersion: 1, createdAt: now, archivedAt: null
  };
  await db.run("INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?)", [project.workspaceId, name, now]);
  await db.run("INSERT INTO projects (id, workspace_id, data_json, created_at) VALUES (?, ?, ?, ?)", [
    project.id, project.workspaceId, JSON.stringify(project), now
  ]);
  for (const [i, text] of texts.entries()) {
    const item: Item = {
      id: createId(), projectId: project.id, externalId: `uji-${i}`, content: { text }, hash: `uji-${i}`, batch: "uji", group: null,
      page: null, sourceRef: null, datasetTags: {}, inAgreementSet: false, createdAt: now
    };
    await db.run("INSERT INTO items (id, project_id, external_id, position, data_json) VALUES (?, ?, ?, ?, ?)", [
      item.id, project.id, item.externalId, i, JSON.stringify(item)
    ]);
  }
  const labels = [["pos", "Positif", "#B8F28A"], ["neg", "Negatif", "#FF9DB8"]].map(([id, label, color], order) => ({
    id, name: label, meaning: "", color, key: String(order + 1), order, archived: false
  }));
  const field = { id: "asal", name: "Asal", meaning: "", kind: "text", options: [], filledBy: "organizer", order: 0 };
  const labelSet = { id: createId(), projectId: project.id, version: 1, labels, sampleFields: [field], createdAt: now };
  await db.run("INSERT INTO label_set_versions (id, project_id, version, data_json) VALUES (?, ?, 1, ?)", [
    labelSet.id, project.id, JSON.stringify(labelSet)
  ]);
  return project.id;
}
