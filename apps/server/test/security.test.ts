import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSorotApp } from "../src/app.js";
import { computeTotpCode } from "../src/auth/service.js";
import { createDiskFileStore } from "../src/files/disk.js";
import { validateWebhookUrl } from "../src/webhooks.js";
import { importPii } from "../src/verify/import.js";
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
      headers: { "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body)
    });

  it("answers no data route without a session", async () => {
    const open = new Set(["/api/health", "/api/auth/me", "/api/auth/logout"]);
    const refused: string[] = [];
    for (const r of srv.app.routes) {
      if (r.method === "ALL" || !r.path.startsWith("/api/") || open.has(r.path)) continue;
      const path = r.path.replace(/:\w+/g, pid);
      const res = await srv.app.request(path, {
        method: r.method,
        ...(r.method === "GET" ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify({ id: pid, projectId: pid }) })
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

  it("refuses other sites, broken or huge requests, and leaks no internals", async () => {
    expect((await post("/api/auth/login", {}, { origin: "https://evil.example" })).status).toBe(403);
    const broken = await post("/api/auth/login", "{nope");
    expect([broken.status, await broken.json()]).toEqual([400, { error: "invalid_request" }]);
    expect((await post("/api/auth/login", { username: "x".repeat(2_000_000) })).status).toBe(413);
    const res = await srv.app.request("/api/health");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toContain("base-uri 'none'");
    const login = await post("/api/auth/login", { username: "labadmin", password: PASSWORD });
    expect(login.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Lax/);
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

it("refuses webhooks to private or local addresses", async () => {
  for (const url of ["http://example.com", "https://localhost", "https://127.0.0.1", "https://2130706433", "https://0x7f.1", "https://[::1]",
    "https://[::ffff:127.0.0.1]", "https://10.1.2.3", "https://169.254.169.254/latest/meta-data", "https://100.64.0.1", "file:///etc/passwd"]) {
    expect((await validateWebhookUrl(url)).ok, url).toBe(false);
  }
});
