import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parquetWriteBuffer } from "hyparquet-writer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createId } from "@sorot/core";
import { createDiskFileStore } from "../src/files/disk.js";
import { importPii } from "../src/verify/import.js";
import { TEST_DIALECTS, createTestServer, type TestUser } from "./helpers.js";

// Invented rows only: the real dataset is private.
function row(i: number) {
  const code = `ZX-${1000 + i}`;
  const text = `Halo 👋 pesanan ${code} belum tiba, kata Sari.`;
  const at = (s: string) => Array.from(text.slice(0, text.indexOf(s))).length;
  const span = (s: string, label: string, m: string) => ({
    start: BigInt(at(s)), end: BigInt(at(s) + s.length), label, text: s, action: "mask", mention_id: m, persona_id: "1"
  });
  return {
    record_id: `rec${i}`,
    text,
    masked_text: `Halo 👋 pesanan [ORDER_ID] belum tiba, kata [PERSON].`,
    entities: [span(code, "ORDER_ID", "m1"), span("Sari", "PERSON", "m2")],
    hard_negatives: [],
    domain: "ecommerce"
  };
}
const rows = (from: number, n: number) => Array.from({ length: n }, (_, i) => row(from + i));
const opts = { projectName: "PII", dataset: "example/pii", revision: "abc" };

describe.each(TEST_DIALECTS)("PII verification (%s)", (dialect) => {
  let srv: Awaited<ReturnType<typeof createTestServer>>;
  let admin: TestUser;
  let ani: TestUser;
  let budi: TestUser;
  let pid: string;
  let base: string;

  async function setup(overlap: number, n = 4) {
    const res = await importPii(srv.db, [{ split: "test", rows: rows(0, n) }], { ...opts, overlap });
    pid = res.projectId;
    base = `/api/verify/${pid}`;
    ani = await srv.member(pid, "reviewer", "ani");
    budi = await srv.member(pid, "reviewer", "budi");
    return res;
  }
  beforeEach(async () => {
    srv = await createTestServer(dialect);
    admin = await srv.admin();
  });
  afterEach(() => srv.close());

  const next = async (u: TestUser) => (await u.call("POST", `${base}/next`, { claim: true })).body.tasks as any[];
  const strip = (e: any) => ({ start: e.start, end: e.end, label: e.label, text: e.text, action: e.action });
  const answer = (task: any, extra: Record<string, unknown> = {}) => ({
    id: createId(), parentId: task.parentId, kind: "submit", seconds: 5,
    entities: task.item.content.entities.map(strip), maskOk: true, sentenceOk: true, comment: "", ...extra
  });
  const submit = (u: TestUser, task: any, extra?: Record<string, unknown>) =>
    u.call("POST", `${base}/items/${task.item.id}/revisions`, answer(task, extra));
  const summary = async () => (await admin.call("GET", `${base}/summary`)).body;

  it("imports test before train, adds nothing on a second run, and refuses bad rows", async () => {
    const splits = [{ split: "test", rows: rows(0, 10) }, { split: "train", rows: rows(10, 20) }];
    const first = await importPii(srv.db, splits, opts);
    expect(first).toMatchObject({ added: 30, alreadyThere: 0, doubleChecked: 3 });
    expect(await importPii(srv.db, splits, opts)).toMatchObject({ projectId: first.projectId, added: 0, alreadyThere: 30 });
    const list = (await admin.call("GET", `/api/verify/${first.projectId}/items`)).body.items;
    expect(list.slice(0, 10).every((i: any) => i.split === "test")).toBe(true);

    const bad = { ...row(99), masked_text: "salah" };
    await expect(importPii(srv.db, [{ split: "test", rows: [bad] }], { ...opts, projectName: "B" })).rejects.toThrow(/rec99/);
  });

  it("lists my rows in a steady order, and never opens someone else's", async () => {
    await setup(0, 25);
    const first = await next(ani);
    const list = async (u: TestUser) => (await u.call("GET", `${base}/rows`)).body.rows as any[];
    const before = await list(ani);
    expect(before.map((r) => r.id)).toEqual(first.map((x) => x.item.id));
    await submit(ani, first[0]);
    const after = await list(ani);
    expect(after.map((r) => r.id)).toEqual(before.map((r) => r.id));
    expect(after.filter((r) => r.done).map((r) => r.id)).toEqual([first[0].item.id]);
    const tasks = async (u: TestUser) => (await u.call("GET", `${base}/tasks?ids=${first[0].item.id}`)).body.tasks as any[];
    expect((await tasks(ani))[0].saved.submitted).toBe(true);
    expect(await tasks(budi)).toEqual([]);

    for (const task of first.slice(1)) await submit(ani, task);
    expect(await next(ani)).toHaveLength(5);
    const both = await list(ani);
    expect(both).toHaveLength(25);
    expect(both.slice(0, 20).every((r) => r.done && !r.latest)).toBe(true);
    expect(both.slice(20).every((r) => !r.done && r.latest)).toBe(true);
  });

  it("shows each reviewer their own finds and final decisions, and nothing about anyone else", async () => {
    await setup(1, 2);
    const me = async (u: TestUser) => (await u.call("GET", `${base}/me`)).body;
    expect(await me(ani)).toMatchObject({ waiting: 0, outcomes: {}, finds: { missed: 0 }, decisions: { same: 0, other: 0 } });
    const [a, b] = await next(ani);
    const [code, name] = a.item.content.entities.map(strip);
    // One mark dropped, one with another label.
    await submit(ani, a, { entities: [{ ...name, label: "USERNAME" }], maskOk: false, comment: "bukan" });
    await submit(ani, b, { sentenceOk: false, comment: "salah ketik" });
    expect(await me(ani)).toMatchObject({ waiting: 0, outcomes: { changed: 1, flagged: 1 }, finds: { missed: 0, label: 1, visible: 1, boundary: 0, sentence: 1 }, decisions: { same: 0, other: 0 } });
    expect((await me(ani)).hours.reduce((n: number, h: any) => n + h.n, 0)).toBe(2);

    const theirs = await next(budi);
    expect(await me(budi)).toMatchObject({ waiting: 2, outcomes: {}, finds: { label: 0 }, decisions: { learn: [] } });
    for (const task of theirs) await submit(budi, task);
    const queue = (await admin.call("GET", `${base}/decisions`)).body.tasks;
    const row = queue.find((x: any) => x.item.id === a.item.id);
    const final = { id: createId(), action: "approve", reason: "", entities: [code, name], maskOk: true, sentenceOk: true, comment: "", basedOn: row.answers.map((x: any) => x.id) };
    expect((await admin.call("POST", `${base}/items/${row.item.id}/decision`, final)).status).toBe(200);
    expect((await me(ani)).decisions).toMatchObject({ same: 0, other: 1, learn: [{ text: a.item.content.text }] });
    expect((await me(ani)).decisions.learn[0].differences).toHaveLength(2);
    expect((await me(budi)).decisions).toMatchObject({ same: 1, other: 0, learn: [] });
  });

  it("records text as not personal data, keeps it visible, and never masks it", async () => {
    await setup(0, 1);
    const [task] = await next(ani);
    const marks = task.item.content.entities.map(strip);
    marks[0] = { ...marks[0], label: "BENIGN" };
    expect((await submit(ani, task, { entities: marks, maskOk: false })).status).toBe(400);
    marks[0].action = "retain";
    expect((await submit(ani, task, { entities: marks, maskOk: false })).status).toBe(200);
    const [found] = (await admin.call("GET", `${base}/decisions`)).body.tasks;
    const { entities } = found.answers[0].answer;
    expect(entities[0]).toMatchObject({ label: "BENIGN", action: "retain", text: "ZX-1000" });
    await admin.call("POST", `${base}/items/${task.item.id}/decision`, {
      id: createId(), action: "approve", entities, maskOk: false, sentenceOk: true, basedOn: found.answers.map((a: any) => a.id)
    });
    const line = await admin.call("GET", `${base}/export`);
    const text = typeof line.body === "string" ? line.body : JSON.stringify(line.body);
    expect(text).toContain("BENIGN");
    expect(text).toContain("pesanan ZX-1000 belum tiba, kata [PERSON]");
  });

  it("shows results as they come in, but hides a row's answers from anyone who still has to check it", async () => {
    await setup(1, 1);
    const [mine] = await next(ani);
    await submit(ani, mine, { sentenceOk: false, comment: "aneh" });
    const boss = await srv.member(pid, "organizer", "boss");
    const feed = async (u: TestUser, q = "") => (await u.call("GET", `${base}/feed${q}`)).body.events as any[];
    expect((await feed(admin))[0]).toMatchObject({ kind: "check", what: "flagged", comment: "aneh" });
    expect(await feed(admin, "?what=clean")).toEqual([]);
    expect((await ani.call("GET", `${base}/feed`)).status).toBe(403);
    await next(boss);
    expect((await feed(boss))[0]).toMatchObject({ what: "hidden", comment: "" });
    expect((await boss.call("GET", `${base}/items/${mine.item.id}`)).body).toMatchObject({ blind: true, answers: [] });
    expect((await admin.call("GET", `${base}/items/${mine.item.id}`)).body).toMatchObject({ blind: false, answers: [{ answer: { comment: "aneh" } }] });
    const team = (await summary()).team;
    expect(team.people.find((p: any) => p.done === 1)).toMatchObject({ clean: 0, waiting: 0 });
    expect(team.hours.reduce((n: number, h: any) => n + h.n, 0)).toBe(1);
    expect((await ani.call("GET", `${base}/summary`)).body.team).toBeNull();
  });

  it("pages through rows and filters by part, label, status and text", async () => {
    const splits = [{ split: "test", rows: rows(0, 60) }, { split: "train", rows: rows(60, 10) }];
    pid = (await importPii(srv.db, splits, { ...opts, overlap: 0 })).projectId;
    const get = async (q: string) => (await admin.call("GET", `/api/verify/${pid}/items${q}`)).body;
    expect(await get("?page=2")).toMatchObject({ total: 70, pages: 2 });
    expect((await get("?page=2")).items[0].number).toBe(51);
    expect(await get("?split=train")).toMatchObject({ total: 10, items: { length: 10 } });
    expect((await get("?label=PERSON&state=open")).total).toBe(70);
    expect((await get("?label=PERS_N")).total).toBe(0);
    expect((await get("?state=verified")).total).toBe(0);
    expect((await get("?q=zx-1003")).items.map((i: any) => i.externalId)).toEqual(["rec3"]);
    const counts = (await admin.call("GET", `/api/verify/${pid}/label-counts`)).body.labels;
    expect(counts).toEqual([{ label: "ORDER_ID", n: 70 }, { label: "PERSON", n: 70 }]);
  });

  it("lets organizers set how many people must sign off", async () => {
    await setup(0, 2);
    const [task] = await next(ani);
    await submit(ani, task);
    expect(await summary()).toMatchObject({ minReviewers: 1, verified: 1, open: 1 });
    expect((await ani.call("POST", `${base}/settings`, { minReviewers: 2 })).status).toBe(403);
    expect((await admin.call("POST", `${base}/settings`, { minReviewers: 0 })).status).toBe(400);
    expect((await admin.call("POST", `${base}/settings`, { minReviewers: 2 })).status).toBe(200);
    expect(await summary()).toMatchObject({ minReviewers: 2, verified: 0, open: 2 });
    const second = (await next(budi)).find((x) => x.item.id === task.item.id);
    await submit(budi, second);
    expect(await summary()).toMatchObject({ verified: 1, open: 1 });
  });

  it("signs off a shared row after one check, and reopens it when the second person differs", async () => {
    await setup(1, 1);
    const [a] = await next(ani);
    await submit(ani, a);
    expect(await summary()).toMatchObject({ verified: 1 });
    expect((await admin.call("GET", `${base}/map`)).body.rows).toEqual([]);
    const [b] = await next(budi);
    const marks = b.item.content.entities.map(strip);
    marks[1].label = "ALIAS";
    await submit(budi, b, { entities: marks, maskOk: false });
    expect(await summary()).toMatchObject({ verified: 0, decision: 1 });
    const map = (await admin.call("GET", `${base}/map`)).body;
    expect(map.people).toHaveLength(2);
    expect(map.rows[0].pairs[0]).toMatchObject({ kind: "label", differences: [{ text: "Sari" }] });
    expect((await ani.call("GET", `${base}/map`)).status).toBe(403);
  });

  it("carries a proposed sentence through the decision into the export, leaving the text alone", async () => {
    await setup(0, 1);
    const [task] = await next(ani);
    const text = task.item.content.text as string;
    expect((await submit(ani, task, { sentenceOk: false, sentenceFix: text })).body.error).toBe("comment_required");
    expect((await submit(ani, task, { sentenceOk: false, sentenceFix: "Halo, pesanan saya belum tiba." })).status).toBe(200);
    const [open] = (await budi.call("GET", `${base}/decisions`)).body.tasks;
    const { id, answer: proposed } = open.answers[0];
    expect(proposed.sentenceFix).toBe("Halo, pesanan saya belum tiba.");
    const decided = await budi.call("POST", `${base}/items/${task.item.id}/decision`, {
      ...proposed, id: createId(), action: "approve", reason: "", basedOn: [id]
    });
    expect(decided.status).toBe(200);
    const line = JSON.parse((await admin.call("GET", `${base}/export`)).text);
    expect(line.text).toBe(text);
    expect(line.verification).toMatchObject({ sentence_ok: false, suggested_text: "Halo, pesanan saya belum tiba." });
  });

  it("gives an invited organizer the whole dashboard, and an invited reviewer only their work", async () => {
    await setup(0);
    const join = async (role: string, username: string) => {
      const invite = (await admin.call("POST", "/api/invitations", { projectId: pid, role })).body;
      const res = await srv.app.request("/api/invitations/accept", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000" },
        body: JSON.stringify({ token: invite.token, username, password: "kopi tubruk malang pagi 2026" })
      });
      expect(res.status).toBe(200);
      const cookie = res.headers.get("set-cookie")!.split(";")[0]!;
      return async (method: string, path: string, body?: unknown) =>
        (await srv.app.request(path, {
          method,
          headers: { cookie, origin: "http://127.0.0.1:3000", "content-type": "application/json" },
          ...(body ? { body: JSON.stringify(body) } : {})
        })).status;
    };
    const lead = await join("organizer", "ketua");
    const reviewer = await join("reviewer", "citra");
    for (const path of ["summary", "decisions", "agreement"]) {
      expect(await lead("GET", `${base}/${path}`)).toBe(200);
    }
    for (const path of ["items", "export"]) {
      expect(await lead("GET", `${base}/${path}`)).toBe(200);
      expect(await reviewer("GET", `${base}/${path}`)).toBe(403);
    }
    expect(await lead("POST", "/api/invitations", { projectId: pid, role: "reviewer" })).toBe(200);
    expect(await reviewer("POST", "/api/invitations", { projectId: pid, role: "reviewer" })).toBe(403);
    expect(await reviewer("POST", `${base}/next`, { claim: true })).toBe(200);
  });

  it("loads a batch with the same number of queries whether it holds 2 rows or 20", async () => {
    await setup(0, 22);
    const count = async (u: TestUser) => {
      const spies = [vi.spyOn(srv.db, "get"), vi.spyOn(srv.db, "all")];
      const tasks = await next(u);
      const n = spies.reduce((sum, s) => sum + s.mock.calls.length, 0);
      spies.forEach((s) => s.mockRestore());
      return { rows: tasks.length, n };
    };
    const [big, small] = [await count(ani), await count(budi)];
    expect([big.rows, small.rows]).toEqual([20, 2]);
    expect(big.n).toBe(small.n);
  });

  it("lets a reviewer add a label that everyone can then use", async () => {
    await setup(0);
    const added = await ani.call("POST", `${base}/labels`, { name: "nomor meja" });
    expect(added).toMatchObject({ status: 200, body: { name: "NOMOR_MEJA", labelSet: { version: 2 } } });
    expect(added.body.labelSet.labels.map((l: any) => l.name)).toEqual(["ORDER_ID", "PERSON", "NOMOR_MEJA"]);
    // Adding it twice changes nothing.
    expect((await budi.call("POST", `${base}/labels`, { name: "Nomor-Meja" })).body.labelSet.version).toBe(2);
    expect((await ani.call("POST", `${base}/labels`, { name: "!!" })).body.error).toBe("bad_label");
    const outsider = await srv.member(createId(), "reviewer", "luar");
    expect((await outsider.call("POST", `${base}/labels`, { name: "X" })).status).toBe(404);

    const [task] = await next(budi);
    const entities = task.item.content.entities.map(strip);
    entities[1].label = "NOMOR_MEJA";
    expect((await submit(budi, task, { entities, maskOk: false })).status).toBe(200);
  });

  it("gives each row to one reviewer and finishes unchanged rows without a second look", async () => {
    await setup(0);
    const [a, b] = await Promise.all([next(ani), next(budi)]);
    const ids = [...a, ...b].map((t) => t.item.id);
    expect(ids).toHaveLength(4);
    expect(new Set(ids).size).toBe(4);
    const [who, tasks] = a.length ? ([ani, a] as const) : ([budi, b] as const);
    expect((await submit(who, tasks[0])).status).toBe(200);
    expect(await summary()).toMatchObject({ total: 4, verified: 1, open: 3, decision: 0 });
    // A row someone else holds is not writable.
    const other = who === ani ? budi : ani;
    expect((await submit(other, tasks[1])).status).toBe(404);
  });

  it("keeps drafts private to status, restores them, and refuses stale or invalid answers", async () => {
    await setup(0);
    const [task] = await next(ani);
    const draft = await submit(ani, task, { kind: "draft", comment: "nanti" });
    expect(draft.status).toBe(200);
    expect(await summary()).toMatchObject({ open: 4 });
    const again = (await next(ani)).find((t) => t.item.id === task.item.id);
    expect(again.saved).toMatchObject({ submitted: false, answer: { comment: "nanti" } });

    expect((await submit(ani, task)).body.error).toBe("changed_elsewhere");
    expect((await submit(ani, again, { sentenceOk: false })).body.error).toBe("comment_required");
    expect((await submit(ani, again, { entities: [] })).body.error).toBe("changed_masks_marked_correct");
    const shifted = again.item.content.entities.map(strip);
    shifted[0].start += 1;
    expect((await submit(ani, again, { entities: shifted, maskOk: false })).body.error).toBe("text_mismatch");
  });

  it("hides the first answer on a double-checked row and never lets a reviewer decide on their own", async () => {
    await setup(1, 1);
    const [a] = await next(ani);
    await submit(ani, a, { entities: [], maskOk: false, comment: "rahasia-ani" });
    const seen = await budi.call("POST", `${base}/next`, { claim: true });
    expect(seen.text).not.toContain("rahasia-ani");
    for (const path of [`${base}/decisions`, `/api/store/projects/${pid}/revisions`, `/api/store/projects/${pid}/decisions`]) {
      expect((await budi.call("GET", path)).text).not.toContain("rahasia-ani");
    }
    await submit(budi, seen.body.tasks[0]);
    expect(await summary()).toMatchObject({ decision: 1 });

    expect((await ani.call("GET", `${base}/decisions`)).body.tasks).toEqual([]);
    const [d] = (await admin.call("GET", `${base}/decisions`)).body.tasks;
    const basedOn = d.answers.map((x: any) => x.id);
    const body = { id: createId(), action: "approve", basedOn, ...d.answers[0].answer };
    expect((await ani.call("POST", `${base}/items/${a.item.id}/decision`, body)).status).toBe(403);
    expect((await admin.call("POST", `${base}/items/${a.item.id}/decision`, { ...body, basedOn: [] })).status).toBe(409);
    expect((await admin.call("POST", `${base}/items/${a.item.id}/decision`, body)).status).toBe(200);
    expect(await summary()).toMatchObject({ verified: 1, decision: 0 });
  });

  it("sends a row back with a reason and accepts the new answer", async () => {
    await setup(0, 1);
    const [a] = await next(ani);
    await submit(ani, a, { sentenceOk: false, comment: "aneh" });
    const [d] = (await budi.call("GET", `${base}/decisions`)).body.tasks;
    await budi.call("POST", `${base}/items/${a.item.id}/decision`, {
      id: createId(), action: "request_revision", reason: "cek lagi", basedOn: d.answers.map((x: any) => x.id)
    });
    expect((await ani.call("GET", `${base}/me`)).body.waiting).toBe(1);
    const [again] = await next(ani);
    expect(again.returnedReason).toBe("cek lagi");
    expect((await submit(ani, again)).status).toBe(200);
    expect(await summary()).toMatchObject({ verified: 1, open: 0 });
  });

  it("reports agreement by first answers and exports corrected, anonymous rows", async () => {
    await setup(1, 4);
    const a = await next(ani);
    const b = await next(budi);
    for (const [i, t] of a.entries()) {
      await submit(ani, t, i === 0 ? { entities: [strip(t.item.content.entities[0])], maskOk: false } : {});
    }
    for (const t of b) await submit(budi, t);
    const agree = (await admin.call("GET", `${base}/agreement`)).body;
    expect(agree).toMatchObject({ pairs: 4, enough: false, exactSpans: 0.75, mask: { yes: 3, no: 0, split: 1 } });
    expect(agree.spanF1).toBeCloseTo(14 / 15, 10);

    const [d] = (await admin.call("GET", `${base}/decisions`)).body.tasks;
    const chosen = d.answers.find((x: any) => x.answer.entities.length === 1);
    await admin.call("POST", `${base}/items/${d.item.id}/decision`, {
      id: createId(), action: "approve", basedOn: d.answers.map((x: any) => x.id), ...chosen.answer
    });
    expect((await ani.call("GET", `${base}/export`)).status).toBe(403);
    const text = (await admin.call("GET", `${base}/export`)).text;
    const lines = text.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toHaveLength(4);
    const fixed = lines.find((l) => l.record_id === d.item.externalId);
    expect(fixed.masked_text).toBe("Halo 👋 pesanan [ORDER_ID] belum tiba, kata Sari.");
    expect(fixed.entities[0].mention_id).toBe("m1");
    expect(fixed.verification).toMatchObject({ status: "verified", masks_changed: true });
    expect(text).not.toContain(ani.id);
  });

  it("returns a departed reviewer's rows to the pool", async () => {
    await setup(0);
    await next(ani);
    expect(await next(budi)).toHaveLength(0);
    expect((await ani.call("POST", `${base}/release`, { userId: ani.id })).status).toBe(403);
    expect((await admin.call("POST", `${base}/release`, { userId: ani.id })).body.released).toBe(4);
    expect(await next(budi)).toHaveLength(4);
  });

  const comment = (body: string, extra: Record<string, unknown> = {}) => ({ id: createId(), commentId: createId(), kind: "tanya", body, segment: { start: 0, end: 4 }, ...extra });
  const threadsOf = async (u: TestUser, itemId: string) => u.call("GET", `${base}/items/${itemId}/threads`);

  it("hides comments, counts and names from anyone who has not answered the row", async () => {
    await setup(1, 1);
    const cici = await srv.member(pid, "reviewer", "cici");
    const [mine] = await next(ani);
    const [theirs] = await next(budi);
    const id = mine.item.id;
    const first = comment("Apakah ini PII?");
    expect((await ani.call("POST", `${base}/items/${id}/threads`, first)).status).toBe(200);
    expect((await ani.call("POST", `${base}/items/${id}/threads`, first)).status).toBe(200); // Retried.
    expect((await threadsOf(ani, id)).body.threads).toHaveLength(1);

    // Budi holds the row but has not answered; Cici does not hold it.
    expect((await threadsOf(budi, id)).body).toEqual({ blind: true, threads: [] });
    expect((await budi.call("GET", `${base}/threads?show=all`)).body).toEqual({ open: 0, threads: [] });
    expect((await budi.call("POST", `${base}/threads/${first.id}/comments`, { id: createId(), body: "x" })).status).toBe(404);
    expect((await threadsOf(cici, id)).status).toBe(404);
    expect((await cici.call("POST", `${base}/items/${id}/threads`, comment("x"))).status).toBe(404);
    expect((await cici.call("GET", `${base}/threads?show=all`)).body.threads).toEqual([]);
    for (const u of [budi, cici]) {
      const old = await u.call("GET", `/api/store/projects/${pid}/threads`);
      expect(old.status).toBe(409);
      expect(old.text).not.toContain("PII?");
    }
    expect((await ani.call("PUT", `/api/store/threads/${first.id}`, { id: first.id, projectId: pid, itemId: id, rule: { version: 9 }, comments: [] })).status).toBe(409);

    await submit(budi, theirs);
    const seen = (await threadsOf(budi, id)).body;
    expect(seen).toMatchObject({ blind: false, threads: [{ segment: { start: 0, end: 4 }, comments: [{ body: "Apakah ini PII?", mine: false, who: null, number: 1 }] }] });
    expect(JSON.stringify(seen)).not.toMatch(new RegExp(`ani|${ani.id}`));
    expect((await threadsOf(admin, id)).body.threads[0].comments[0].who).toBe("ani");
  });

  it("does not show other people's answers on rows a reviewer may still be given", async () => {
    await setup(1, 1);
    const [mine] = await next(ani);
    await submit(ani, mine, { sentenceOk: false, comment: "rahasia" });
    expect((await budi.call("GET", `/api/store/projects/${pid}/revisions`)).body).toEqual([]);
    expect((await ani.call("GET", `/api/store/projects/${pid}/revisions`)).body).toHaveLength(1);
  });

  it("keeps every reply sent at once, and lets only the asker or an organizer finish a thread", async () => {
    await setup(1, 1);
    for (const u of [ani, budi]) await submit(u, (await next(u))[0]);
    const { id } = (await admin.call("GET", `${base}/items`)).body.items[0];
    const first = comment("Satu");
    await ani.call("POST", `${base}/items/${id}/threads`, first);
    await Promise.all([ani, budi, admin, ani, budi].map((u, i) => u.call("POST", `${base}/threads/${first.id}/comments`, { id: createId(), body: `balasan ${i}` })));
    expect((await threadsOf(ani, id)).body.threads[0].comments).toHaveLength(6);
    expect((await budi.call("POST", `${base}/threads/${first.id}/done`, { done: true })).status).toBe(403);
    expect((await ani.call("POST", `${base}/threads/${first.id}/done`, { done: true })).status).toBe(200);
    expect((await budi.call("GET", `${base}/threads`)).body).toMatchObject({ open: 0, threads: [] });
    expect((await budi.call("GET", `${base}/threads?show=done`)).body.threads).toHaveLength(1);
  });

  it("numbers reviewers the same way in every list", async () => {
    await setup(1, 1);
    for (const u of [ani, budi]) await submit(u, (await next(u))[0]);
    const { id } = (await admin.call("GET", `${base}/items`)).body.items[0];
    const cici = await srv.member(pid, "reviewer", "cici");
    await srv.db.run("INSERT INTO assignments (id, project_id, item_id, annotator_id, data_json) VALUES (?, ?, ?, ?, ?)", [createId(), pid, id, cici.id, JSON.stringify({ createdAt: "2026-01-01" })]);
    const [task] = (await cici.call("GET", `${base}/tasks?ids=${id}`)).body.tasks;
    expect((await submit(cici, task)).status).toBe(200);
    const [fromAni, fromBudi] = [comment("dari ani"), comment("dari budi")];
    await ani.call("POST", `${base}/items/${id}/threads`, fromAni);
    await new Promise((resolve) => setTimeout(resolve, 2));
    await budi.call("POST", `${base}/items/${id}/threads`, fromBudi);
    await ani.call("POST", `${base}/threads/${fromAni.id}/done`, { done: true });
    const numbers = async (path: string) =>
      Object.fromEntries((await cici.call("GET", `${base}${path}`)).body.threads.map((th: any) => [th.comments[0].body, th.comments[0].number]));
    const all = { "dari ani": 1, "dari budi": 2 };
    expect(await numbers("/threads?show=open")).toEqual({ "dari budi": 2 });
    expect(await numbers("/threads?show=done")).toEqual({ "dari ani": 1 });
    expect(await numbers("/threads?show=all")).toEqual(all);
    expect(await numbers(`/items/${id}/threads`)).toEqual(all);
  });

  it("changes the guideline only when an organizer publishes the picked rules", async () => {
    await setup(0, 1);
    const [task] = await next(ani);
    const first = comment("Kode pesanan selalu ditutup.", { kind: "usul_aturan" });
    await ani.call("POST", `${base}/items/${task.item.id}/threads`, first);
    expect((await ani.call("POST", `${base}/threads/${first.id}/rule`, { rule: true })).status).toBe(403);
    await admin.call("POST", `${base}/threads/${first.id}/rule`, { rule: true });
    const guidelines = async () => (await ani.call("GET", `/api/store/projects/${pid}/guidelines`)).body as any[];
    const before = await guidelines();
    expect((await admin.call("GET", `${base}/guideline-draft`)).body.rules).toEqual([{ id: first.id, text: "Kode pesanan selalu ditutup." }]);
    const version = before.at(-1)?.version ?? 0;
    const send = (v: number) => admin.call("POST", `${base}/guideline`, { version: v, rules: [{ id: first.id, text: "Kode pesanan ditutup." }] });
    expect((await send(version + 5)).status).toBe(409);
    expect((await send(version)).status).toBe(200);
    const after = await guidelines();
    expect(after).toHaveLength(before.length + 1);
    expect(after.at(-1).markdown).toContain("- Kode pesanan ditutup.");
    expect((await admin.call("GET", `${base}/guideline-draft`)).body.rules).toEqual([]);
  });

  const field = (extra: Record<string, unknown> = {}) => ({
    id: createId(), name: "Kesulitan", kind: "one", filledBy: "annotator", required: true,
    options: [{ id: createId(), name: "Mudah" }, { id: createId(), name: "Sulit" }], ...extra
  });

  it("adds tags without changing the state of answers given before", async () => {
    await setup(1, 2);
    const [a1, a2] = await next(ani);
    const mine = await next(budi);
    await submit(ani, a1);
    await submit(ani, a2, { sentenceOk: false, comment: "aneh" });
    await submit(budi, mine.find((x) => x.item.id === a2.item.id));
    const tag = field();
    expect((await ani.call("POST", `${base}/fields`, { field: tag })).status).toBe(403);
    expect((await admin.call("POST", `${base}/fields`, { field: tag })).status).toBe(200);

    const again = (await budi.call("GET", `${base}/tasks?ids=${a1.item.id}`)).body;
    expect(again.fields).toMatchObject([{ name: "Kesulitan", required: true }]);
    expect((await submit(budi, again.tasks[0])).body.error).toBe("tags_required");
    expect((await submit(budi, again.tasks[0], { tags: { [tag.id]: "bukan pilihan" } })).body.error).toBe("bad_tag");
    expect((await submit(budi, again.tasks[0], { tags: { [tag.id]: tag.options[1]!.id, asing: "x" } })).status).toBe(200);
    // The same marks and verdict still agree, although only one of them filled in the tag.
    expect(await summary()).toMatchObject({ verified: 1, decision: 1 });

    // Answers from before the tag can still be settled.
    const [open] = (await admin.call("GET", `${base}/decisions`)).body.tasks;
    const res = await admin.call("POST", `${base}/items/${open.item.id}/decision`, {
      ...open.answers[0].answer, id: createId(), action: "approve", basedOn: open.answers.map((x: any) => x.id)
    });
    expect(res.status).toBe(200);
    const found = async (value: string) => (await admin.call("GET", `${base}/items?tag=${encodeURIComponent(`${tag.id}|${value}`)}`)).body.total;
    expect([await found(tag.options[1]!.id), await found(tag.options[0]!.id)]).toEqual([1, 0]);
  });

  it("keeps tags, labels, formulas and settings when an older Settings page saves", async () => {
    await setup(0, 1);
    const store = `/api/store/projects/${pid}`;
    const old = { project: (await admin.call("GET", "/api/store/projects")).body.find((p: any) => p.id === pid), labels: (await admin.call("GET", `${store}/label-sets`)).body.at(-1), guide: (await admin.call("GET", `${store}/guidelines`)).body };
    const tag = field();
    await admin.call("POST", `${base}/fields`, { field: tag });
    await ani.call("POST", `${base}/labels`, { name: "nama panggilan" });
    await admin.call("POST", `${base}/formulas`, { formula: { id: createId(), name: "Selisih", language: "lod", source: "AVG([beda])" } });
    await admin.call("POST", `${base}/settings`, { minReviewers: 3 });

    const id = createId();
    const labels = old.labels.labels.map((l: any) => ({ ...l, color: "#123456" }));
    expect((await admin.call("PUT", `/api/store/label-sets/${id}`, { ...old.labels, id, version: old.labels.version + 1, labels, sampleFields: [] })).status).toBe(200);
    expect((await admin.call("PUT", store, { ...old.project, activeLabelSetVersion: old.labels.version + 1 })).status).toBe(200);
    const now = (await admin.call("GET", `${store}/label-sets`)).body.at(-1);
    expect(now).toMatchObject({ version: old.labels.version + 3, sampleFields: [{ id: tag.id }] });
    expect(now.labels[0].color).toBe("#123456");
    expect(now.labels.map((l: any) => l.name)).toContain("NAMA_PANGGILAN");
    expect((await admin.call("GET", "/api/store/projects")).body.find((p: any) => p.id === pid)).toMatchObject({ annotatorsPerItem: 3, formulas: [{ name: "Selisih" }] });

    const version = old.guide.at(-1)?.version ?? 0;
    const guide = (v: number) => admin.call("PUT", `/api/store/guidelines/${createId()}`, { id: createId(), projectId: pid, version: v, markdown: "baru", createdAt: new Date().toISOString() });
    expect((await guide(version + 1)).status).toBe(200);
    expect((await guide(version + 1)).status).toBe(409);
  });

  it("fills tags from the dataset and by organizers, archives choices, and exports readable columns", async () => {
    await setup(0, 3);
    const wave = field({ name: "Gelombang", filledBy: "organizer", required: false });
    await admin.call("POST", `${base}/fields`, { field: wave });
    const data = await admin.call("POST", `${base}/fields`, { field: field({ id: "dataset:domain", name: "Bidang", filledBy: "dataset", required: false, options: [] }) });
    expect(data.body.labelSet.sampleFields[1]).toMatchObject({ id: "dataset:domain", kind: "one", options: [{ id: "ecommerce" }] });
    const items = (await admin.call("GET", `${base}/items`)).body.items;
    const fill = (value: unknown) => admin.call("POST", `${base}/tags`, { itemIds: [items[0].id, items[1].id], fieldId: wave.id, value });
    expect((await ani.call("POST", `${base}/tags`, { itemIds: [items[0].id], fieldId: wave.id, value: wave.options[0]!.id })).status).toBe(403);
    await fill(wave.options[0]!.id);
    await new Promise((resolve) => setTimeout(resolve, 2));
    expect((await fill(wave.options[1]!.id)).status).toBe(200);
    const total = async (id: string, value: string) => (await admin.call("GET", `${base}/items?tag=${encodeURIComponent(`${id}|${value}`)}`)).body.total;
    expect([await total(wave.id, wave.options[0]!.id), await total(wave.id, wave.options[1]!.id), await total("dataset:domain", "ecommerce")]).toEqual([0, 2, 3]);

    expect((await admin.call("POST", `${base}/fields`, { field: { ...wave, kind: "text" } })).body.error).toBe("tag_form_fixed");
    const less = await admin.call("POST", `${base}/fields`, { field: { ...wave, options: [wave.options[0]] } });
    expect(less.body.labelSet.sampleFields[0].options).toMatchObject([{ name: "Mudah", archived: false }, { name: "Sulit", archived: true }]);
    const lines = (await admin.call("GET", `${base}/export`)).text.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => l.tag_gelombang)).toEqual(["Sulit", "Sulit", undefined]);
    expect(lines.every((l) => l.tag_bidang === "ecommerce")).toBe(true);

    // A tag kept from reviewers does not reach them.
    await admin.call("POST", `${base}/fields`, { field: { ...wave, visibleToAnnotator: false } });
    const [task] = await next(ani);
    expect(JSON.stringify(task.tags)).not.toContain(wave.id);
    expect((await ani.call("GET", `/api/store/projects/${pid}/sample-field-revisions`)).status).toBe(409);
  });

  it("gives formulas anonymous finished pairs, and saves formulas for organizers only", async () => {
    await setup(1, 2);
    const [a1, a2] = await next(ani);
    const mine = await next(budi);
    await submit(ani, a1);
    await submit(budi, mine.find((x) => x.item.id === a1.item.id), { sentenceOk: false, comment: "aneh" });
    await submit(ani, a2);
    const pairs = await admin.call("GET", `${base}/pairs`);
    expect(pairs.body.rows).toHaveLength(1);
    expect(pairs.body.rows[0]).toMatchObject({ beda: 1, jenis: "answer", detik: 5, bagian: "test" });
    expect([pairs.body.rows[0].A, pairs.body.rows[0].B].sort()).toEqual(["clean", "flagged"]);
    expect(pairs.text).not.toMatch(/ani|budi|ZX-|Sari/);
    expect((await ani.call("GET", `${base}/pairs`)).status).toBe(403);
    const formula = { id: createId(), name: "Selisih", language: "lod", source: "AVG([beda])" };
    expect((await ani.call("POST", `${base}/formulas`, { formula })).status).toBe(403);
    expect((await admin.call("POST", `${base}/formulas`, { formula })).body.project.formulas).toMatchObject([{ name: "Selisih" }]);
    expect((await admin.call("POST", `${base}/formulas`, { remove: formula.id })).body.project.formulas).toEqual([]);
  });
});

describe.each(TEST_DIALECTS)("Chunked PII import (%s)", (dialect) => {
  it("gives a 401-row import unique positions", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sorot-pii-"));
    const srv = await createTestServer(dialect, createDiskFileStore(dir));
    try {
      const admin = await srv.admin();
      const make = (from: number, n: number) => {
        const built = rows(from, n).map((r) => ({
          ...r,
          entities: r.entities.map((e) => ({ ...e, start: Number(e.start), end: Number(e.end) }))
        }));
        return new Uint8Array(
          parquetWriteBuffer({
            columnData: [
              { name: "record_id", data: built.map((r) => r.record_id), type: "STRING" },
              { name: "text", data: built.map((r) => r.text), type: "STRING" },
              { name: "masked_text", data: built.map((r) => r.masked_text), type: "STRING" },
              { name: "entities", data: built.map((r) => JSON.stringify(r.entities)), type: "STRING" },
              { name: "hard_negatives", data: built.map((r) => JSON.stringify(r.hard_negatives)), type: "STRING" }
            ]
          })
        );
      };
      const form = new FormData();
      form.set("train", new File([make(0, 401)], "train.parquet"));
      form.set("test", new File([make(1000, 1)], "test.parquet"));
      form.set("projectName", "PII posisi");
      form.set("dataset", "uji/pii");
      form.set("revision", "1");
      form.set("overlap", "0");
      const started = await admin.send("/api/verify/import-files", { method: "POST", body: form });
      expect(started.status).toBe(200);
      const body = (await started.json()) as { projectId: string; jobId: string };
      for (let i = 0; i < 20; i += 1) {
        const step = await admin.call("POST", `/api/jobs/${body.jobId}/step`);
        if (step.body.status === "done") break;
      }
      const reviewer = await srv.member(body.projectId, "reviewer", "klaim");
      for (let i = 0; i < 30; i += 1) {
        await reviewer.call("POST", `/api/verify/${body.projectId}/next`, { claim: true });
        const n = Number((await srv.db.get<{ n: number }>("SELECT COUNT(*) AS n FROM items WHERE project_id = ?", [body.projectId]))?.n ?? 0);
        if (n >= 402) break;
      }
      const positions = (await srv.db.all<{ position: number }>("SELECT position FROM items WHERE project_id = ? ORDER BY position", [body.projectId])).map(
        (row) => Number(row.position)
      );
      expect(positions.length).toBeGreaterThan(0);
      expect(new Set(positions).size).toBe(positions.length);
    } finally {
      await srv.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
