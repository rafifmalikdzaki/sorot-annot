import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createId } from "@sorot/core";
import { importPii } from "../src/verify/import.js";
import { TEST_DIALECTS, createTestServer, itemBody, projectBody, revisionBody, type TestUser } from "./helpers.js";

const row = (i: number) => ({
  record_id: `r${i}`, text: "Halo Sari", masked_text: "Halo [PERSON]", hard_negatives: [],
  entities: [{ start: 5, end: 9, label: "PERSON", text: "Sari", action: "mask" }]
});

describe.each(TEST_DIALECTS)("Projects page numbers (%s)", (dialect) => {
  let srv: Awaited<ReturnType<typeof createTestServer>>;
  let admin: TestUser;
  let pii: string;
  let plain: string;
  beforeEach(async () => {
    srv = await createTestServer(dialect);
    admin = await srv.admin();
    pii = (await importPii(srv.db, [{ split: "test", rows: [row(1), row(2), row(3)] }], { projectName: "A", dataset: "x/y", revision: "1" })).projectId;
    plain = createId();
    await admin.call("PUT", `/api/store/projects/${plain}`, projectBody(plain));
  });
  afterEach(() => srv.close());

  const cards = async (who: TestUser) => {
    const res = await who.call("GET", "/api/projects/summary");
    expect(res.status).toBe(200);
    return new Map((res.body.projects as Array<{ id: string }>).map((p) => [p.id, p as Record<string, unknown>]));
  };

  it("asks for a session", async () => {
    expect((await srv.app.request("/api/projects/summary")).status).toBe(401);
  });

  it("shows managers every row, and only the projects they belong to", async () => {
    const lead = await srv.member(pii, "organizer", "ketua");
    const items = [itemBody(plain), itemBody(plain)];
    await admin.call("POST", "/api/store/items/bulk", items);
    const budi = await srv.member(plain, "annotator", "budi");
    await budi.call("POST", `/api/projects/${plain}/label-next`, { claim: true });
    const sent = await budi.call("POST", "/api/store/revisions", revisionBody(plain, items[0]!.id, budi.id));
    expect(sent.status).toBeLessThan(300);

    const all = await cards(admin);
    expect(all.get(pii)).toMatchObject({ total: 3, done: 0, lastActivity: null });
    expect(all.get(plain)).toMatchObject({ total: 2, done: 1 });
    expect(all.get(plain)!.lastActivity).toEqual(expect.any(String));
    expect([...(await cards(lead)).keys()]).toEqual([pii]);
  });

  it("shows other people only their own work", async () => {
    const [rina, sari] = [await srv.member(pii, "reviewer", "rina"), await srv.member(pii, "reviewer", "sari")];
    const itemId = (await srv.db.get<{ id: string }>("SELECT id FROM items WHERE project_id = ?", [pii]))!.id;
    await srv.db.run("INSERT INTO assignments (id, project_id, item_id, annotator_id, data_json) VALUES (?, ?, ?, ?, '{}')", [
      createId(), pii, itemId, rina.id
    ]);
    const rev = revisionBody(pii, itemId, rina.id);
    await srv.db.run(
      `INSERT INTO annotation_revisions (id, project_id, item_id, actor_id, parent_id, created_at, submitted, outcome, data_json)
       VALUES (?, ?, ?, ?, NULL, ?, 1, 'clean', ?)`,
      [rev.id, pii, itemId, rina.id, rev.createdAt, JSON.stringify(rev)]
    );
    expect((await cards(rina)).get(pii)).toMatchObject({ total: 1, done: 1, lastActivity: rev.createdAt });
    // Nothing tells Sari that somebody answered, or when.
    expect((await cards(sari)).get(pii)).toEqual({ id: pii, total: 0, done: 0, lastActivity: null, resetRequests: 0 });
    expect((await cards(sari)).has(plain)).toBe(false);
    expect((await cards(admin)).get(pii)).toMatchObject({ total: 3, done: 1 });
  });

  it("counts only password resets the viewer can help with", async () => {
    const lead = await srv.member(pii, "organizer", "ketua");
    const rina = await srv.member(pii, "reviewer", "rina");
    for (const id of [lead.id, rina.id]) {
      await srv.db.run("INSERT INTO auth_meta (key, value) VALUES (?, ?)", [`resetreq:${id}`, new Date().toISOString()]);
    }
    expect((await cards(admin)).get(pii)!.resetRequests).toBe(2);
    expect((await cards(lead)).get(pii)!.resetRequests).toBe(1);
    expect((await cards(rina)).get(pii)!.resetRequests).toBe(0);
    expect((await cards(admin)).get(plain)!.resetRequests).toBe(0);
  });
});
