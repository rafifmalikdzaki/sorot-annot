import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createId } from "@sorot/core";
import { createDiskFileStore } from "../src/files/disk.js";
import { TEST_DIALECTS, createTestServer, itemBody, projectBody, type TestUser } from "./helpers.js";

describe.each(TEST_DIALECTS)("Paged rows, queues and jobs (%s)", (dialect) => {
  let srv: Awaited<ReturnType<typeof createTestServer>>;
  let admin: TestUser;
  let projectId: string;
  let dir: string;

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "sorot-scale-"));
    srv = await createTestServer(dialect, createDiskFileStore(dir));
    admin = await srv.admin();
    projectId = createId();
    await admin.call("PUT", `/api/store/projects/${projectId}`, projectBody(projectId));
    await admin.call(
      "POST",
      "/api/store/items/bulk",
      Array.from({ length: 12 }, () => itemBody(projectId))
    );
  });
  afterEach(async () => {
    await srv.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("returns one page of rows and a search hit", async () => {
    const page = await admin.call("GET", `/api/store/projects/${projectId}/item-page?limit=5&after=0`);
    expect(page.status).toBe(200);
    expect(page.body.items).toHaveLength(5);
    expect(page.body.total).toBe(12);
    expect(page.body.next).toBe(5);
    const found = await admin.call("GET", `/api/store/projects/${projectId}/item-page?limit=5&q=kalimat`);
    expect(found.status).toBe(200);
  });

  it("reserves a labeling batch for an annotator and hides the gold mark", async () => {
    const items = (await admin.call("GET", `/api/store/projects/${projectId}/items`)).body as Array<{ id: string }>;
    await admin.call("POST", `/api/projects/${projectId}/gold`, { itemId: items[0]!.id, answer: [] });
    const ani = await srv.member(projectId, "annotator", "ani");
    const before = await ani.call("GET", `/api/store/projects/${projectId}/items`);
    expect(before.body).toEqual([]);
    const queue = await ani.call("POST", `/api/projects/${projectId}/label-next`, { claim: true });
    expect(queue.status).toBe(200);
    expect(queue.body.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(queue.body)).not.toContain('"test"');
    const mine = await ani.call("GET", `/api/store/projects/${projectId}/items`);
    expect(mine.body.length).toBe(queue.body.items.length);
  });

  it("refreshes an unused invite and stops the old link", async () => {
    const made = await admin.call("POST", "/api/invitations", { projectId, role: "reviewer" });
    expect(made.status).toBe(200);
    const refreshed = await admin.call("POST", `/api/invitations/${made.body.id}/refresh?projectId=${projectId}`);
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.inviteUrl).toContain("/undang#token=");
    expect(refreshed.body.id).not.toBe(made.body.id);
    const old = await srv.app.request("/api/invitations/accept", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000" },
      body: JSON.stringify({ token: made.body.token, username: "lama", password: "kopi tubruk malang pagi 2026", displayName: "Lama" })
    });
    expect(old.status).toBe(400);
    const open = (await admin.call("GET", `/api/invitations?projectId=${projectId}`)).body.invitations as Array<{ id: string; revokedAt: string | null }>;
    expect(open.find((row) => row.id === made.body.id)?.revokedAt).toBeTruthy();
    expect(open.find((row) => row.id === refreshed.body.id)?.revokedAt).toBeNull();
  });

  it("serves a gold row in the labeling queue without saying it is a check", async () => {
    const items = (await admin.call("GET", `/api/store/projects/${projectId}/items`)).body as Array<{ id: string }>;
    await admin.call("POST", `/api/projects/${projectId}/gold`, { itemId: items[0]!.id, answer: [{ type: "class", label: "pos" }] });
    const ani = await srv.member(projectId, "annotator", "sari");
    const queue = await ani.call("POST", `/api/projects/${projectId}/label-next`, { claim: true });
    expect(queue.status).toBe(200);
    expect((queue.body.items as Array<{ id: string }>).some((item) => item.id === items[0]!.id)).toBe(true);
    expect(JSON.stringify(queue.body)).not.toMatch(/"test"\s*:/);
  });

  it("imports a PII project for a manager and finishes a bundle job in steps", async () => {
    const imported = await admin.call("POST", "/api/verify/import", {
      projectName: "PII browser",
      dataset: "uji/pii",
      revision: "1",
      overlap: 0,
      splits: [
        {
          split: "test",
          rows: [{ record_id: "a", text: "Halo Sari", masked_text: "Halo [PERSON]", entities: [{ start: 5, end: 9, label: "PERSON", text: "Sari", action: "mask" }] }]
        }
      ]
    });
    expect(imported.status).toBe(200);
    expect(imported.body.added).toBe(1);

    const job = await admin.call("POST", `/api/projects/${projectId}/jobs`, { kind: "bundle" });
    expect(job.status).toBe(200);
    let status = "running";
    for (let i = 0; i < 5 && status !== "done"; i += 1) {
      status = (await admin.call("POST", `/api/jobs/${job.body.id}/step`)).body.status;
    }
    const done = await admin.call("GET", `/api/jobs/${job.body.id}`);
    expect(done.body.status).toBe("done");
    expect(done.body.items).toBeUndefined();

    const ani = await srv.member(projectId, "annotator", "ani");
    expect((await ani.call("POST", `/api/projects/${projectId}/jobs`, { kind: "bundle" })).status).toBe(403);
  });

  it("keeps the same labeling hold on a second label-next", async () => {
    const ani = await srv.member(projectId, "annotator", "tahan");
    const first = await ani.call("POST", `/api/projects/${projectId}/label-next`, { claim: true });
    expect(first.status).toBe(200);
    const firstIds = ((await ani.call("GET", `/api/store/projects/${projectId}/assignments`)).body as Array<{ id: string }>).map((row) => row.id).sort();
    expect(firstIds.length).toBeGreaterThan(0);
    const second = await ani.call("POST", `/api/projects/${projectId}/label-next`, { claim: true });
    expect(second.status).toBe(200);
    const secondIds = ((await ani.call("GET", `/api/store/projects/${projectId}/assignments`)).body as Array<{ id: string }>).map((row) => row.id).sort();
    expect(secondIds).toEqual(firstIds);
    expect((second.body.items as Array<{ id: string }>).map((item) => item.id).sort()).toEqual(
      (first.body.items as Array<{ id: string }>).map((item) => item.id).sort()
    );
  });

  it("lets an existing account accept a second-project invite", async () => {
    const other = createId();
    await admin.call("PUT", `/api/store/projects/${other}`, projectBody(other));
    const ani = await srv.member(projectId, "annotator", "ani");
    const invite = await admin.call("POST", "/api/invitations", { projectId: other, role: "annotator" });
    expect(invite.status).toBe(200);
    const accepted = await ani.call("POST", "/api/invitations/accept", {
      token: invite.body.token,
      username: "ani",
      password: "kopi tubruk malang pagi 2026"
    });
    expect(accepted.status).toBe(200);
    expect(accepted.body.projectId).toBe(other);
    expect((await ani.call("GET", `/api/store/projects/${other}`)).status).toBe(200);
  });

  it("exports with the asked format, scope, and anonymize flag", async () => {
    const job = await admin.call("POST", `/api/projects/${projectId}/jobs`, { kind: "export", format: "csv", scope: "annotations", anonymize: true });
    expect(job.status).toBe(200);
    const step = await admin.call("POST", `/api/jobs/${job.body.id}/step`);
    expect(step.body.status).toBe("done");
    const done = await admin.call("GET", `/api/jobs/${job.body.id}`);
    expect(done.body.download).toBeTruthy();
    const file = await admin.call("GET", `/api/jobs/${job.body.id}/file`);
    expect(file.status).toBe(200);
    expect(file.text.length).toBeGreaterThan(0);
  });
});
