import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createId } from "@sorot/core";
import { instantiateTemplate } from "@sorot/template";
import {
  TEST_DIALECTS,
  createTestServer,
  itemBody,
  projectBody,
  revisionBody,
  type TestUser
} from "./helpers.js";

describe.each(TEST_DIALECTS)("server trust rules (%s)", (dialect) => {
  let srv: Awaited<ReturnType<typeof createTestServer>>;
  let admin: TestUser;
  let ani: TestUser;
  let budi: TestUser;
  let rev: TestUser;
  const pid = createId();
  let item: ReturnType<typeof itemBody>;

  beforeEach(async () => {
    srv = await createTestServer(dialect);
    admin = await srv.admin();
    expect((await admin.call("PUT", `/api/store/projects/${pid}`, projectBody(pid))).status).toBe(200);
    ani = await srv.member(pid, "annotator", "ani");
    budi = await srv.member(pid, "annotator", "budi");
    rev = await srv.member(pid, "reviewer", "rina");
    item = itemBody(pid);
    expect((await admin.call("POST", "/api/store/items/bulk", [item])).status).toBe(200);
    await ani.call("POST", `/api/projects/${pid}/label-next`, { claim: true });
    await budi.call("POST", `/api/projects/${pid}/label-next`, { claim: true });
  });
  afterEach(() => srv.close());

  it("records the signed-in person as author of revisions, decisions and comments", async () => {
    await ani.call("POST", "/api/store/revisions", revisionBody(pid, item.id, budi.id));
    const revs = (await admin.call("GET", `/api/store/projects/${pid}/revisions`)).body;
    expect(revs.map((r: any) => r.actorId)).toEqual([ani.id]);

    // A reviewer who labelled the item cannot decide on it by naming someone else.
    await rev.call("POST", "/api/store/revisions", revisionBody(pid, item.id, rev.id));
    const decision = {
      id: createId(),
      projectId: pid,
      itemId: item.id,
      reviewerId: admin.id,
      segment: null,
      labelId: null,
      action: "approve",
      reason: "",
      createdAt: new Date().toISOString()
    };
    expect((await rev.call("POST", "/api/store/decisions", decision)).status).toBe(403);

    const tid = createId();
    const comment = (id: string, authorId: string, body: string) => ({
      id, threadId: tid, authorId, kind: "tanya", body, createdAt: new Date().toISOString()
    });
    const thread = { id: tid, projectId: pid, itemId: item.id, segment: null, createdAt: new Date().toISOString() };
    const c1 = comment(createId(), budi.id, "asli");
    await ani.call("PUT", `/api/store/threads/${tid}`, { ...thread, comments: [c1] });
    await budi.call("PUT", `/api/store/threads/${tid}`, { ...thread, comments: [{ ...c1, body: "diubah" }] });
    const threads = (await admin.call("GET", `/api/store/projects/${pid}/threads`)).body;
    expect(threads[0].comments).toMatchObject([{ authorId: ani.id, body: "asli" }]);
  });

  it("lets only organizers pick rules, keeps the place in the text, and hides messages until a row is answered", async () => {
    const id = createId();
    const url = `/api/store/threads/${id}`;
    const now = new Date().toISOString();
    const base = { id, projectId: pid, itemId: item.id, segment: { start: 0, end: 3 }, createdAt: now };
    const say = (body: string) => ({ id: createId(), threadId: id, authorId: "x", kind: "tanya", body, createdAt: now });
    const first = say("dari ani");
    const read = async (who: typeof ani) => (await who.call("GET", `/api/store/projects/${pid}/threads`)).body.filter((th: { id: string }) => th.id === id);
    await ani.call("PUT", url, { ...base, comments: [first], rule: { version: 4 } });
    // Nobody has answered the row: ani sees her own message, budi sees nothing.
    expect((await read(ani))[0]).toMatchObject({ rule: null, comments: [{ body: "dari ani" }] });
    expect(await read(budi)).toEqual([]);
    await budi.call("PUT", url, { ...base, segment: null, comments: [first], doneAt: now, rule: { version: null } });
    expect((await read(admin))[0]).toMatchObject({ segment: { start: 0, end: 3 }, doneAt: null, rule: null });
    await ani.call("PUT", url, { ...base, comments: [first], doneAt: now });
    await admin.call("PUT", url, { ...base, comments: [first], doneAt: now, rule: { version: 2 } });
    expect((await read(admin))[0]).toMatchObject({ doneAt: now, rule: { version: 2 } });
    // A reply opens the thread again, and a published rule stays published.
    await admin.call("PUT", url, { ...base, comments: [first, say("balasan")], doneAt: now, rule: null });
    expect((await read(admin))[0]).toMatchObject({ doneAt: null, rule: { version: 2 }, comments: [{}, {}] });
  });

  it("keeps organizers out of projects they do not belong to", async () => {
    const other = createId();
    await admin.call("PUT", `/api/store/projects/${other}`, projectBody(other));
    const org = await srv.member(other, "organizer", "oka");

    expect((await org.call("PUT", `/api/store/projects/${pid}`, projectBody(pid, { name: "dibajak" }))).status).toBe(404);
    expect((await org.call("POST", "/api/store/items/bulk", [itemBody(other), itemBody(pid)])).status).toBe(404);
    const stolen = await org.call("POST", "/api/store/items/bulk", [{ ...item, projectId: other }]);
    expect(stolen.status).toBe(409);
    expect((await admin.call("GET", `/api/store/projects/${pid}/items`)).body).toHaveLength(1);
  });

  it("lets an organizer create a project and use it at once", async () => {
    const org = await srv.member(pid, "organizer", "oka");
    const mine = createId();
    expect((await org.call("PUT", `/api/store/projects/${mine}`, projectBody(mine))).status).toBe(200);
    expect((await org.call("POST", "/api/store/items/bulk", [itemBody(mine)])).status).toBe(200);
  });

  it("hides others' decisions and comments until the annotator has submitted", async () => {
    await budi.call("POST", "/api/store/revisions", revisionBody(pid, item.id, budi.id));
    await rev.call("POST", "/api/store/decisions", {
      id: createId(), projectId: pid, itemId: item.id, reviewerId: rev.id, segment: null,
      labelId: "rahasia", action: "approve", reason: "", createdAt: new Date().toISOString()
    });
    expect((await ani.call("GET", `/api/store/projects/${pid}/decisions`)).body).toEqual([]);
    await ani.call("POST", "/api/store/revisions", revisionBody(pid, item.id, ani.id));
    expect((await ani.call("GET", `/api/store/projects/${pid}/decisions`)).body).toHaveLength(1);
  });

  it("shares a validated template with everyone on the project", async () => {
    const template = instantiateTemplate("sentiment", "id");
    expect((await admin.call("PUT", `/api/store/projects/${pid}`, projectBody(pid, { template }))).status).toBe(200);
    expect((await ani.call("GET", `/api/store/projects/${pid}`)).body.template.name).toBe(template.name);
    const bad = await admin.call("PUT", `/api/store/projects/${pid}`, projectBody(pid, { template: { sorot: 9 } }));
    expect(bad.status).toBe(400);
  });
});
