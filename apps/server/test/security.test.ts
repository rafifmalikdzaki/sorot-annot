import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSorotApp } from "../src/app.js";
import { computeTotpCode } from "../src/auth/service.js";
import { createDiskFileStore } from "../src/files/disk.js";
import { validateWebhookUrl } from "../src/webhooks.js";
import { importPii } from "../src/verify/import.js";
import { memberNames } from "../src/members.js";
import { readWelcome } from "../src/welcome.js";
import { runMigrations } from "../src/db/migrations.js";
import { TEST_DIALECTS, createTestServer, type TestUser } from "./helpers.js";

const PASSWORD = "kopi malang pagi enak banget 2026";
const INJECTIONS = ["' OR '1'='1", "'; DROP TABLE users; --", "%' UNION SELECT password_hash FROM users --", "\\", "%", "!"];
const row = {
  record_id: "r1", text: "Halo Sari", masked_text: "Halo [PERSON]", hard_negatives: [],
  entities: [{ start: 5, end: 9, label: "PERSON", text: "Sari", action: "mask" }]
};

describe.each(TEST_DIALECTS)("Attacks (%s)", (dialect) => {
  let srv: Awaited<ReturnType<typeof createTestServer>>;
  let admin: TestUser;
  let pid: string;
  beforeEach(async () => {
    srv = await createTestServer(dialect);
    admin = await srv.admin();
    pid = (await importPii(srv.db, [{ split: "test", rows: [row] }], { projectName: "A", dataset: "x/y", revision: "1" })).projectId;
  });
  afterEach(() => srv.close());

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    srv.app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body)
    });

  it("answers no data route without a session", async () => {
    const open = new Set(["/api/health", "/api/auth/me", "/api/auth/logout", "/api/auth/request-reset"]);
    const refused: string[] = [];
    for (const r of srv.app.routes) {
      if (r.method === "ALL" || !r.path.startsWith("/api/") || open.has(r.path)) continue;
      const path = r.path.replace(/:\w+/g, pid);
      const res = await srv.app.request(path, {
        method: r.method,
        ...(r.method === "GET" ? {} : { headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000" }, body: JSON.stringify({ id: pid, projectId: pid }) })
      });
      refused.push(r.path);
      // Sign-in routes answer 400/401 to nonsense; asking for an email link says the same to everyone.
      if (r.path === "/api/auth/request-link") expect(res.status).toBe(200);
      else expect([400, 401, 403], `${r.method} ${r.path} gave ${res.status}`).toContain(res.status);
    }
    expect(refused.length).toBeGreaterThan(50);
  });

  it("keeps a reviewer out of management, other projects and other roles", async () => {
    const rina = await srv.member(pid, "reviewer", "rina");
    const other = (await importPii(srv.db, [{ split: "test", rows: [row] }], { projectName: "B", dataset: "x/z", revision: "1" })).projectId;
    for (const [method, path, body] of [
      ["GET", `/api/verify/${pid}/export`], ["GET", `/api/verify/${pid}/items`], ["POST", `/api/verify/${pid}/release`, { userId: "x" }],
      ["GET", "/api/admin/agent-tokens"], ["GET", "/api/activity/verify"], ["POST", "/api/auth/test-email", { to: "a@b.test" }],
      ["GET", `/api/invitations?projectId=${pid}`], ["PUT", `/api/store/projects/${pid}`, { id: pid }],
      ["GET", `/api/store/projects/${other}/items`], ["GET", `/api/store/projects/${other}/members`]
    ] as const) {
      expect([403, 404], `${method} ${path}`).toContain((await rina.call(method, path, body)).status);
    }
    expect((await rina.call("GET", `/api/verify/${other}/summary`)).status).toBe(404);
  });

  it("does not let a reviewer download unassigned verification rows through the store API", async () => {
    const rina = await srv.member(pid, "reviewer", "rina");
    const dumped = await rina.call("GET", `/api/store/projects/${pid}/items`);
    expect(dumped.status).toBe(200);
    expect(dumped.body).toEqual([]);
    const itemId = (await srv.db.get<{ id: string }>("SELECT id FROM items WHERE project_id = ?", [pid]))!.id;
    expect((await rina.call("GET", `/api/store/items/${itemId}`)).status).toBe(404);
    expect((await rina.call("GET", `/api/store/projects/${pid}/assignments`)).body).toEqual([]);
    expect((await rina.call("GET", `/api/store/projects/${pid}/quarantine`)).status).toBe(403);
    expect((await rina.call("GET", `/api/store/projects/${pid}/recipes`)).status).toBe(403);
    expect((await admin.call("GET", `/api/store/projects/${pid}/items`)).body).toHaveLength(1);
    expect((await admin.call("GET", `/api/store/projects/${pid}/recipes`)).status).toBe(200);
    const members = (await rina.call("GET", `/api/store/projects/${pid}/members`)).body as Array<{ email: string | null }>;
    expect(members.every((m) => m.email == null)).toBe(true);
  });

  it("treats injected SQL as plain text", async () => {
    const before = await srv.db.all("SELECT * FROM users");
    for (const text of INJECTIONS) {
      const found = await admin.call("GET", `/api/verify/${pid}/items?q=${encodeURIComponent(text)}`);
      expect(found.status).toBe(200);
      expect(found.body.items).toEqual([]);
      expect((await admin.call("GET", `/api/verify/${encodeURIComponent(text)}/summary`)).status).toBe(404);
      expect((await post("/api/auth/login", { username: text, password: text })).status).toBe(401);
      expect((await post("/api/invitations/accept", { token: text, username: "eve", password: PASSWORD })).status).toBe(400);
    }
    expect((await admin.call("GET", `/api/verify/${pid}/items?q=sari`)).body.items).toHaveLength(1);
    for (const after of ["1; DROP TABLE items", "NaN", "1e99"]) {
      expect((await admin.call("GET", `/api/verify/${pid}/items?after=${encodeURIComponent(after)}`)).body.items).toHaveLength(1);
    }
    expect(await srv.db.all("SELECT * FROM users")).toEqual(before);
  });

  it("does not let an organizer create admins or touch another project's invitations", async () => {
    const lead = await srv.member(pid, "organizer", "ketua");
    const invite = (role: string) => lead.call("POST", "/api/invitations", { projectId: pid, role });
    expect((await invite("admin")).status).toBe(403);
    expect((await invite("root")).status).toBe(400);
    expect((await invite("organizer")).status).toBe(200);

    const other = (await importPii(srv.db, [{ split: "test", rows: [row] }], { projectName: "B", dataset: "x/z", revision: "1" })).projectId;
    await admin.call("POST", "/api/invitations", { projectId: other, role: "reviewer" });
    const id = (await admin.call("GET", `/api/invitations?projectId=${other}`)).body.invitations[0].id;
    await lead.call("DELETE", `/api/invitations/${id}?projectId=${pid}`);
    expect((await admin.call("GET", `/api/invitations?projectId=${other}`)).body.invitations[0].revokedAt).toBeNull();
  });

  it("does not let a stolen password replace the authenticator, and limits code guessing", async () => {
    const res = await post("/api/auth/login", { username: "labadmin", password: PASSWORD });
    const thief = { cookie: res.headers.get("set-cookie")!.split(";")[0]! };
    expect((await post("/api/auth/totp/setup", {}, thief)).status).toBe(403);
    expect((await srv.app.request("/api/store/projects", { headers: thief })).status).toBe(403);
    const codes: number[] = [];
    for (let i = 0; i < 12; i += 1) codes.push((await post("/api/auth/totp/verify", { code: "abcdef" }, thief)).status);
    expect(codes).toEqual([...Array(10).fill(401), 429, 429]);
    expect((await post("/api/auth/totp/recovery", { code: "x" }, thief)).status).toBe(429);
  });

  it("lets an admin restart authenticator setup until the first code is confirmed", async () => {
    const setup = await srv.auth.createAdminSetupToken();
    const res = await post("/api/auth/setup-admin", { token: setup.token, username: "kedua", password: PASSWORD });
    const cookie = { cookie: res.headers.get("set-cookie")!.split(";")[0]! };
    expect((await post("/api/auth/totp/setup", {}, cookie)).status).toBe(200);
    const { secretHex } = (await (await post("/api/auth/totp/setup", {}, cookie)).json()) as { secretHex: string };
    const code = computeTotpCode(secretHex, Math.floor(Date.now() / 30_000));
    expect((await post("/api/auth/totp/verify", { code }, cookie)).status).toBe(200);
    expect((await post("/api/auth/totp/verify", { code }, cookie)).status).toBe(401);
  });

  it("resets a password only through a one-time link, by someone allowed to, and ends old sessions", async () => {
    const lead = await srv.member(pid, "organizer", "ketua@uji.test");
    const rina = await srv.member(pid, "reviewer", "rina@uji.test");
    const link = (by: TestUser, id: string) => by.call("POST", `/api/projects/${pid}/people/${id}/reset-link`);
    expect((await link(rina, lead.id)).status).toBe(403);
    expect((await link(lead, lead.id)).status).toBe(403);
    expect((await link(lead, admin.id)).status).toBe(404);
    const second = await srv.member(pid, "organizer", "kedua@uji.test");
    expect((await link(lead, second.id)).status).toBe(403);
    expect((await link(admin, second.id)).status).toBe(200);

    const token = async () => decodeURIComponent((await link(lead, rina.id)).body.url.split("#token=")[1]);
    const good = await token();
    // Asking again must not break a link that was already sent.
    expect(await token()).toBe(good);
    const reset = (t: string, password: string) => post("/api/auth/reset-password", { token: t, password });
    expect((await reset(good.replace(rina.id, lead.id), "sambal matah enak sekali 2026")).status).toBe(400);
    expect((await reset(good, "pendek")).status).toBe(400);
    expect((await reset(good, "sambal matah enak sekali 2026")).status).toBe(200);
    expect((await reset(good, "sambal matah enak sekali 2027")).status).toBe(400);
    expect((await rina.call("GET", `/api/verify/${pid}/summary`)).status).toBe(401);
    const login = (password: string) => post("/api/auth/login", { username: "rina@uji.test", password });
    expect((await login("kopi tubruk malang pagi 2026")).status).toBe(401);
    expect((await login("sambal matah enak sekali 2026")).status).toBe(200);
  });

  it("sends a reset request only to people who may act on it, and tells the sender nothing", async () => {
    const lead = await srv.member(pid, "organizer", "ketua@uji.test");
    const rina = await srv.member(pid, "reviewer", "rina@uji.test");
    const ask = (email: string) => post("/api/auth/request-reset", { email });
    const stranger = await (await ask("asing@uji.test")).text();
    expect(await (await ask("Rina@uji.test")).text()).toBe(stranger);
    await ask("ketua@uji.test");
    const waiting = async (by: TestUser) => {
      const res = await by.call("GET", `/api/projects/${pid}/people`);
      return (res.body.people as { email: string; resetRequest: unknown }[]).filter((p) => p.resetRequest).map((p) => p.email).sort();
    };
    await expect.poll(() => waiting(admin)).toEqual(["ketua@uji.test", "rina@uji.test"]);
    expect(await waiting(lead)).toEqual(["rina@uji.test"]);
    expect((await rina.call("GET", `/api/projects/${pid}/people`)).status).toBe(403);

    const dismiss = (by: TestUser, id: string) => by.call("DELETE", `/api/projects/${pid}/people/${id}/reset-request`);
    expect((await dismiss(rina, rina.id)).status).toBe(403);
    expect((await dismiss(lead, lead.id)).status).toBe(403);
    expect((await dismiss(admin, lead.id)).status).toBe(200);
    expect(await waiting(admin)).toEqual(["rina@uji.test"]);

    // Using the link closes the request.
    const url = (await lead.call("POST", `/api/projects/${pid}/people/${rina.id}/reset-link`)).body.url as string;
    await post("/api/auth/reset-password", { token: decodeURIComponent(url.split("#token=")[1]!), password: "sambal matah enak" });
    expect(await waiting(lead)).toEqual([]);

    let last = 200;
    for (let i = 0; i < 10; i += 1) last = (await ask("asing@uji.test")).status;
    expect(last).toBe(429);
  });

  it("never uses up an invite on a failed try, and signs the same person in when they open it again", async () => {
    await srv.member(pid, "reviewer", "rina@uji.test");
    const made = await admin.call("POST", "/api/invitations", { projectId: pid, role: "reviewer" });
    const token = made.body.token as string;
    const join = async (username: string, password: string) => {
      const res = await post("/api/invitations/accept", { token, username, password, displayName: "Budi" });
      return { status: res.status, error: ((await res.json()) as { error?: string }).error, cookie: res.headers.get("set-cookie") };
    };
    expect((await join("rina@uji.test", "teh tawar hangat pagi")).error).toBe("username_taken");
    expect((await join("budi@uji.test", "pendek")).error).toBe("passwordShort");
    expect((await join("budi@uji.test", "teh tawar hangat pagi")).status).toBe(200);
    const again = await join("budi@uji.test", "teh tawar hangat pagi");
    expect([again.status, !!again.cookie]).toEqual([200, true]);
    // A used link opens nothing by itself.
    const stolen = await join("budi@uji.test", "bukan kata sandi ini");
    expect([stolen.error, stolen.cookie]).toEqual(["already_used", null]);
    expect((await join("lain@uji.test", "teh tawar hangat pagi")).error).toBe("already_used");
  });

  it("changes your own password only with the current one", async () => {
    const rina = await srv.member(pid, "reviewer", "rina@uji.test");
    const change = (current: string) => rina.call("POST", "/api/auth/password", { current, next: "sambal matah enak sekali 2026" });
    expect((await change("tebakan")).body.error).toBe("wrong_password");
    expect((await change("kopi tubruk malang pagi 2026")).status).toBe(200);
    expect((await rina.call("GET", `/api/verify/${pid}/summary`)).status).toBe(200);
  });

  it("signs in by emailed code, answers strangers the same way, and lets the owner set a password", async () => {
    await srv.member(pid, "reviewer", "rina@uji.test");
    const mail: Array<{ to: string; otp: string }> = [];
    let arrived = () => {};
    const app = createSorotApp({
      db: srv.db,
      authConfig: {
        publicUrl: "http://127.0.0.1:3000", serverSecret: "test-only-secret-32-characters-min",
        mailSender: { sendLoginChallenge: async (to, _link, otp) => { mail.push({ to, otp }); arrived(); }, sendTest: async () => {} }
      }
    });
    const send = (path: string, body: unknown, cookie = "") =>
      app.request(path, { method: "POST", headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000", cookie }, body: JSON.stringify(body) });
    const stranger = await (await send("/api/auth/request-link", { email: "asing@uji.test" })).text();
    const got = new Promise<void>((r) => (arrived = r));
    expect(await (await send("/api/auth/request-link", { email: "Rina@uji.test" })).text()).toBe(stranger);
    await got;
    expect(mail.map((m) => m.to)).toEqual(["rina@uji.test"]);
    const wrong = mail[0]!.otp === "00000000" ? "11111111" : "00000000";
    expect((await send("/api/auth/redeem", { email: "rina@uji.test", otp: wrong })).status).toBe(401);
    const ok = await send("/api/auth/redeem", { email: "rina@uji.test", otp: mail[0]!.otp });
    expect(ok.status).toBe(200);
    expect((await send("/api/auth/redeem", { email: "rina@uji.test", otp: mail[0]!.otp })).status).toBe(401);
    const cookie = ok.headers.get("set-cookie")!.split(";")[0]!;
    expect((await send("/api/auth/password", { next: "sambal matah enak sekali 2026" }, cookie)).status).toBe(200);
  });

  it("refuses other sites, broken or huge requests, and leaks no internals", async () => {
    expect((await post("/api/auth/login", {}, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post("/api/auth/login", {}, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    const signedIn = await post("/api/auth/login", { username: "labadmin", password: PASSWORD });
    let limited = 0;
    for (let i = 0; i < 31; i += 1) {
      limited = (await post("/api/auth/login", { username: "nobody", password: "wrong-password-xx" }, { "x-vercel-forwarded-for": "203.0.113.9" })).status;
    }
    expect(limited).toBe(429);
    const cookie = signedIn.headers.get("set-cookie")?.split(";")[0];
    expect(cookie).toBeTruthy();
    expect(
      (
        await srv.app.request("/api/auth/logout", {
          method: "POST",
          headers: { cookie: cookie!, origin: "http://127.0.0.1:3000", "content-type": "application/json", "sec-fetch-site": "cross-site" },
          body: "{}"
        })
      ).status
    ).toBe(403);
    const broken = await post("/api/auth/login", "{nope");
    expect([broken.status, await broken.json()]).toEqual([400, { error: "invalid_request" }]);
    expect((await post("/api/auth/login", { username: "x".repeat(2_000_000) })).status).toBe(413);
    const res = await srv.app.request("/api/health");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toContain("base-uri 'none'");
    expect(signedIn.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Lax/);
    expect(signedIn.headers.get("set-cookie")).toMatch(/Max-Age=\d+/);
    expect((await post("/api/auth/login", { username: "labadmin", password: PASSWORD }, { origin: "" })).status).toBe(403);
  });

  it("lets an organizer remove a reviewer, and ends that person's access", async () => {
    const lead = await srv.member(pid, "organizer", "ketua@uji.test");
    const rina = await srv.member(pid, "reviewer", "rina@uji.test");
    const other = await srv.member(pid, "organizer", "kedua@uji.test");
    const remove = (by: TestUser, id: string) => by.call("DELETE", `/api/projects/${pid}/people/${id}`);
    expect((await remove(rina, lead.id)).status).toBe(403);
    expect((await remove(lead, lead.id)).status).toBe(403);
    expect((await remove(lead, other.id)).status).toBe(403);
    expect((await remove(lead, admin.id)).status).toBe(404);
    expect((await remove(lead, rina.id)).status).toBe(200);
    expect((await rina.call("GET", `/api/verify/${pid}/summary`)).status).toBe(401);
    const login = await post("/api/auth/login", { username: "rina@uji.test", password: "kopi tubruk malang pagi 2026" });
    expect(login.status).toBe(401);
    const people = (await lead.call("GET", `/api/projects/${pid}/people`)).body.people as { email: string }[];
    expect(people.map((p) => p.email)).not.toContain("rina@uji.test");
    // Their name stays on past checks.
    expect((await memberNames(srv.db)).get(rina.id)).toBe("rina@uji.test");
    expect((await remove(lead, rina.id)).status).toBe(404);
    const again = await srv.member(pid, "reviewer", "rina@uji.test");
    expect((await again.call("GET", `/api/verify/${pid}/me`)).status).toBe(200);
  });
});

it("never serves a file from outside the public or upload folder", async () => {
  const root = mkdtempSync(join(tmpdir(), "sorot-traversal-"));
  const srv = await createTestServer("sqlite");
  try {
    for (const dir of ["public", "public-secret", "files"]) mkdirSync(join(root, dir));
    writeFileSync(join(root, "secret.txt"), "RAHASIA");
    writeFileSync(join(root, "public-secret/x.txt"), "RAHASIA");
    writeFileSync(join(root, "public/index.html"), "beranda");
    const app = createSorotApp({
      db: srv.db, authConfig: { publicUrl: "http://127.0.0.1:3000", serverSecret: "test-only-secret-32-characters-min" },
      staticDir: join(root, "public"), files: createDiskFileStore(join(root, "files")), allowUnauthenticatedContract: true
    });
    const tries = ["../secret.txt", "..%2fsecret.txt", "%2e%2e/secret.txt", "%2e%2e%2fsecret.txt", "..%5csecret.txt", "....//secret.txt",
      "../public-secret/x.txt", "..%2fpublic-secret%2fx.txt", "%252e%252e%252fsecret.txt", "/etc/passwd", "%2fetc%2fpasswd", "..%00/secret.txt"];
    for (const path of tries) {
      for (const base of ["/", "/api/files/", "/assets/"]) {
        const res = await app.request(base + path);
        expect(await res.text(), base + path).not.toMatch(/RAHASIA|root:/);
        expect(res.status, base + path).toBeLessThan(500);
      }
    }
  } finally {
    await srv.close();
    rmSync(root, { recursive: true, force: true });
  }
});

it("asks admins for an authenticator unless the server turns it off", async () => {
  const srv = await createTestServer("sqlite");
  const open = async (adminSecondStep?: boolean) => {
    const authConfig = {
      publicUrl: "http://127.0.0.1:3000",
      serverSecret: "test-only-secret-32-characters-min",
      ...(adminSecondStep === undefined ? {} : { adminSecondStep })
    };
    const app = createSorotApp({ db: srv.db, authConfig });
    const login = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000" },
      body: JSON.stringify({ username: "labadmin", password: "kopi malang pagi enak banget 2026" })
    });
    const cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    return (await app.request("/api/activity", { headers: { cookie } })).status;
  };
  await srv.admin();
  expect(await open()).toBe(403);
  expect(await open(false)).toBe(200);
  await srv.close();
});

it("ignores broken first-screen settings instead of failing", () => {
  const text = { id: "Halo", en: "Hello" };
  expect(readWelcome(JSON.stringify({ title: text, lead: text }))).toEqual({ title: text, lead: text });
  for (const bad of ["{", "null", "[]", JSON.stringify({ title: text }), JSON.stringify({ title: { id: "Halo" }, lead: text })]) {
    expect(readWelcome(bad)).toBeNull();
  }
});

it("starts again on a database it has already upgraded", async () => {
  const srv = await createTestServer("sqlite");
  await expect(runMigrations(srv.db)).resolves.toBeGreaterThan(2);
  await srv.close();
});

it("refuses webhooks to private or local addresses", async () => {
  for (const url of ["http://example.com", "https://localhost", "https://127.0.0.1", "https://2130706433", "https://0x7f.1", "https://[::1]",
    "https://[::ffff:127.0.0.1]", "https://10.1.2.3", "https://169.254.169.254/latest/meta-data", "https://100.64.0.1", "file:///etc/passwd"]) {
    expect((await validateWebhookUrl(url)).ok, url).toBe(false);
  }
});
