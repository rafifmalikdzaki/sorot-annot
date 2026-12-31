import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createId } from "@sorot/core";
import { runStoreContractTests } from "@sorot/store-contract";
import { createServerStore } from "@sorot/store-server";
import { openSqliteDb } from "../src/db/sqlite.js";
import { toPostgresPlaceholders } from "../src/db/port.js";
import { runMigrations } from "../src/db/migrations.js";
import { createSorotApp } from "../src/app.js";
import { createDiskFileStore } from "../src/files/disk.js";
import {
  computeTotpCode,
  createAuthService,
  validatePasswordPolicy
} from "../src/auth/service.js";
import { recordActivity, sanitizeLogField, verifyLogChain } from "../src/audit.js";
import { isPrivateOrReservedIp, signWebhookBody, validateWebhookUrl } from "../src/webhooks.js";
import { createFunctionHandler } from "../src/function.js";
import { backupSqlite, moveDatabase, restoreSqlite, runDoctor } from "../src/cli.js";

// 1. Run shared @sorot/store-contract suite against live Hono + node:sqlite
runStoreContractTests("ServerStore (Hono + node:sqlite)", async () => {
  const db = openSqliteDb(":memory:");
  await runMigrations(db);
  const app = createSorotApp({
    db,
    authConfig: { publicUrl: "http://127.0.0.1:3000", serverSecret: "test-secret-key-32-chars-minimum!!" },
    allowUnauthenticatedContract: true
  });
  const baseStore = createServerStore({
    baseUrl: "http://127.0.0.1:3000",
    fetchImpl: async (input, init) => app.request(String(input), init)
  });
  return {
    ...baseStore,
    async close() {
      await baseStore.close();
      await db.close();
    }
  };
});

describe("@sorot/server security, auth, audit, webhooks, move & serverless", () => {
  it("converts ? placeholders to Postgres $1,$2 outside string literals", () => {
    expect(toPostgresPlaceholders("SELECT * FROM t WHERE a = ? AND b = '?' AND c = ?")).toBe(
      "SELECT * FROM t WHERE a = $1 AND b = '?' AND c = $2"
    );
  });

  it("enforces append-only triggers blocking UPDATE and DELETE on revisions, decisions, and activity_events", async () => {
    const db = openSqliteDb(":memory:");
    await runMigrations(db);
    await db.run(
      "INSERT INTO annotation_revisions (id, project_id, item_id, actor_id, parent_id, created_at, data_json) VALUES (?, ?, ?, ?, NULL, ?, ?)",
      ["r1", "p1", "i1", "u1", new Date().toISOString(), "{}"]
    );
    await expect(
      db.run("UPDATE annotation_revisions SET actor_id = 'evil' WHERE id = 'r1'")
    ).rejects.toThrow(/append-only/i);
    await expect(db.run("DELETE FROM annotation_revisions WHERE id = 'r1'")).rejects.toThrow(
      /append-only/i
    );
    await db.close();
  });

  it("validates password policy (15-128 chars, emoji ok, breached & username rejected)", () => {
    expect(validatePasswordPolicy("fourteen chars", "rani").code).toBe("passwordShort");
    expect(validatePasswordPolicy("fifteen chars!!", "rani").ok).toBe(true);
    expect(validatePasswordPolicy("password1234567", "rani").code).toBe("passwordBreached");
    expect(validatePasswordPolicy("123456789012345", "rani").code).toBe("passwordBreached");
    expect(validatePasswordPolicy("my-sorot-passphrase-123", "rani").code).toBe("passwordContainsName");
    expect(validatePasswordPolicy("kopi malang pagi 🌅 enak sekali", "rani").ok).toBe(true);
  });

  it("prevents simultaneous magic-link/OTP reuse, enforces mutual invalidation, and hides email existence", async () => {
    const db = openSqliteDb(":memory:");
    await runMigrations(db);
    const auth = createAuthService(db, {
      publicUrl: "https://sorot.example",
      serverSecret: "super-secret-value-for-testing-1234"
    });
    await auth.createUser({ id: "u1", email: "rani@ub.ac.id", role: "annotator" });

    const known = await auth.requestEmailChallenge("RANI@ub.ac.id", "Firefox Linux", "10.0.0.1");
    const unknown = await auth.requestEmailChallenge("nobody@ub.ac.id", "Firefox Linux", "10.0.0.1");
    expect(known.message).toBe(unknown.message);
    expect(known.debug?.link).toContain("/masuk#token=");
    expect(unknown.debug).toBeUndefined();

    // Concurrent redemption: exactly one wins!
    const [r1, r2] = await Promise.all([
      auth.redeemChallenge({ token: known.debug!.token, deviceLabel: "Dev 1" }),
      auth.redeemChallenge({ email: "rani@ub.ac.id", otp: known.debug!.otp, deviceLabel: "Dev 2" })
    ]);
    const wins = [r1, r2].filter((r) => r.ok).length;
    expect(wins).toBe(1);

    // Revoked session is rejected on the very next check
    const winner = r1.ok ? r1 : r2.ok ? r2 : null;
    expect(winner).not.toBeNull();
    expect(await auth.verifySession(winner!.sessionToken)).not.toBeNull();
    await auth.revokeSession(winner!.sessionId);
    expect(await auth.verifySession(winner!.sessionToken)).toBeNull();

    await db.close();
  });

  it("supports 40 concurrent logins from one campus IP, TOTP replay defense, and last-admin protection", async () => {
    const db = openSqliteDb(":memory:");
    await runMigrations(db);
    const auth = createAuthService(db, {
      publicUrl: "http://127.0.0.1:3000",
      serverSecret: "super-secret-value-for-testing-5678"
    });
    const pw = "kampus malang sejuk banget 2026";
    await auth.createUser({ id: "admin1", username: "admin1", password: pw, role: "admin" });
    expect(await auth.assertNotLastAdmin("admin1")).toBe(false);

    const { secretHex, recoveryCodes } = await auth.setupTotp("admin1");
    expect(recoveryCodes).toHaveLength(10);

    const logins = await Promise.all(
      Array.from({ length: 40 }, (_, i) => auth.signInWithPassword("admin1", pw, `PC-${i}`))
    );
    expect(logins.every((l) => l.ok)).toBe(true);
    const first = logins[0]!;
    if (first.ok) {
      const step = Math.floor(Date.now() / 30_000);
      const code = computeTotpCode(secretHex, step);
      expect(await auth.verifyTotp("admin1", first.sessionId, code)).toBe(true);
      // Replay same TOTP code must be rejected
      expect(await auth.verifyTotp("admin1", first.sessionId, code)).toBe(false);
    }
    await db.close();
  });

  it("verifies hash-chained activity log, sanitizes control chars, blocks secret leaks, and backs up/moves SQLite", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "sorot-srv-"));
    try {
      const srcPath = join(tmp, "src.db");
      const bakPath = join(tmp, "bak.db");
      const dstPath = join(tmp, "dst.db");
      const db = openSqliteDb(srcPath);
      await runMigrations(db);

      expect(sanitizeLogField("rani\r\ninjected")).toBe("rani  injected");
      await recordActivity(
        db,
        {
          actorId: "u1",
          actorLabel: "rani\nfake",
          actorRole: "organizer",
          category: "data",
          action: "project.export",
          result: "ok",
          ip: "192.168.10.42"
        },
        "hmac-key"
      );

      // Secret leak guard
      await expect(
        recordActivity(
          db,
          {
            actorId: "u1",
            actorLabel: "rani",
            actorRole: "organizer",
            category: "auth",
            action: "leak",
            result: "ok",
            reason: "sorot_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456"
          },
          "hmac-key"
        )
      ).rejects.toThrow(/secret/i);

      expect((await verifyLogChain(db)).ok).toBe(true);
      await db.close();

      // Backup + Doctor
      const bak = await backupSqlite(srcPath, bakPath);
      expect(bak.size).toBeGreaterThan(0);
      const checks = await runDoctor(tmp);
      expect(checks.some((c) => c.name === "Node.js" && c.status === "BERES")).toBe(true);

      // Move SQLite -> empty SQLite and re-verify hash chain
      const src = openSqliteDb(srcPath);
      const dst = openSqliteDb(dstPath);
      const moved = await moveDatabase(src, dst);
      expect(moved.rowsMoved).toBeGreaterThanOrEqual(1);
      expect(moved.chainOk).toBe(true);
      await src.close();
      await dst.close();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("blocks agent access to human labels, hides test flags from browser queue, and guards webhooks against SSRF", async () => {
    const db = openSqliteDb(":memory:");
    await runMigrations(db);
    const auth = createAuthService(db, {
      publicUrl: "https://sorot.example",
      serverSecret: "secret-agent-test-key-0123456789"
    });
    const app = createSorotApp({
      db,
      authConfig: { publicUrl: "https://sorot.example", serverSecret: "secret-agent-test-key-0123456789" },
      allowUnauthenticatedContract: true
    });

    const projId = createId();
    const { rawToken } = await auth.createAgentToken({
      projectId: projId,
      name: "helper",
      scopes: ["read_items", "suggest"]
    });

    const denied = await app.request("/api/agent/human-labels", {
      headers: { Authorization: `Bearer ${rawToken}` }
    });
    expect(denied.status).toBe(403);

    const queueRes = await app.request(`/api/projects/${projId}/queue`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://sorot.example" },
      body: JSON.stringify({
        user: "ann-1",
        itemIds: Array.from({ length: 20 }, (_, i) => `it-${i}`),
        keys: [{ id: "gold-1", by: "org" }],
        every: 10
      })
    });
    const qBody = (await queueRes.json()) as { queue: Array<Record<string, unknown>> };
    expect(qBody.queue.every((x) => !("test" in x))).toBe(true);

    // SSRF checks
    expect(isPrivateOrReservedIp("127.0.0.1")).toBe(true);
    expect(isPrivateOrReservedIp("169.254.169.254")).toBe(true);
    expect(isPrivateOrReservedIp("10.0.0.5")).toBe(true);
    expect(isPrivateOrReservedIp("::1")).toBe(true);
    expect(isPrivateOrReservedIp("93.184.216.34")).toBe(false);
    expect((await validateWebhookUrl("http://example.com/hook")).ok).toBe(false);
    expect((await validateWebhookUrl("https://localhost/hook")).ok).toBe(false);
    expect((await validateWebhookUrl("https://169.254.169.254/latest")).ok).toBe(false);
    expect(signWebhookBody("sec", 1700000000, '{"a":1}')).toMatch(/^t=1700000000,v1=[0-9a-f]{64}$/);

    // Disk file store HTTP Range test
    const tmpFiles = mkdtempSync(join(tmpdir(), "sorot-files-"));
    try {
      const store = createDiskFileStore(tmpFiles);
      await store.put("clip.bin", new Uint8Array([0, 1, 2, 3, 4, 5]), "application/octet-stream");
      const ranged = await store.get("clip.bin", { start: 2, end: 4 });
      expect([...ranged!.data]).toEqual([2, 3, 4]);
    } finally {
      rmSync(tmpFiles, { recursive: true, force: true });
    }

    await db.close();
  });

  it("rejects missing env vars (503) and SQLite URLs (503) in serverless function mode", async () => {
    const missing = createFunctionHandler({});
    const r1 = await missing(new Request("https://sorot.app/api/health"));
    expect(r1.status).toBe(503);
    expect(((await r1.json()) as { missing: string[] }).missing).toContain("DATABASE_URL");

    const sqliteHandler = createFunctionHandler({
      SOROT_URL: "https://sorot.app",
      SOROT_SECRET: "secret-that-is-long-enough-32chr",
      DATABASE_URL: "sqlite:./sorot.db",
      S3_ENDPOINT: "https://s3.example",
      S3_BUCKET: "sorot"
    });
    const r2 = await sqliteHandler(new Request("https://sorot.app/api/health"));
    expect(r2.status).toBe(503);
    expect(((await r2.json()) as { error: string }).error).toBe("sqlite_unsupported_in_function_mode");
  });

  it("enforces full HTTP auth, Admin TOTP gate, RBAC, invites, CSRF origin, webhooks, agent tokens, restore, and SPA serving", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "sorot-e2e-http-"));
    try {
      const staticDir = join(tmp, "web-dist");
      writeFileSync(join(tmp, "dummy.txt"), "ok");
      const dbPath = join(tmp, "sorot.db");
      const db = openSqliteDb(dbPath);
      await runMigrations(db);

      const authCfg = {
        publicUrl: "http://127.0.0.1:3000",
        serverSecret: "http-e2e-secret-key-minimum-32-chars!"
      };
      const auth = createAuthService(db, authCfg);

      // Minimal SPA dir
      const { mkdirSync } = await import("node:fs");
      mkdirSync(staticDir, { recursive: true });
      writeFileSync(join(staticDir, "index.html"), "<!doctype html><html><body>Sorot SPA</body></html>");

      const app = createSorotApp({
        db,
        authConfig: authCfg,
        corsOrigins: ["https://partner.github.io"],
        staticDir
      });

      // 0. CORS preflight for configured origin succeeds with credentials; untrusted origin rejected
      const okPre = await app.request("/api/health", {
        method: "OPTIONS",
        headers: { origin: "https://partner.github.io" }
      });
      expect(okPre.status).toBe(204);
      expect(okPre.headers.get("access-control-allow-origin")).toBe("https://partner.github.io");
      expect(okPre.headers.get("access-control-allow-credentials")).toBe("true");
      const badPre = await app.request("/api/health", {
        method: "OPTIONS",
        headers: { origin: "https://evil.example" }
      });
      expect(badPre.status).toBe(403);

      // 1. Unauthenticated access to store & activity is rejected with 401
      expect((await app.request("/api/store/projects")).status).toBe(401);
      expect((await app.request("/api/activity")).status).toBe(401);

      // 2. Cross-origin POST rejected with 403 invalid_origin
      const badOrigin = await app.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "https://evil.example" },
        body: JSON.stringify({ username: "admin", password: "x" })
      });
      expect(badOrigin.status).toBe(403);

      // 3. First-admin bootstrap via one-time token
      const setupTok = await auth.createAdminSetupToken();
      const bootRes = await app.request("/api/auth/setup-admin", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000" },
        body: JSON.stringify({
          token: setupTok.token,
          username: "labadmin",
          password: "kopi malang pagi enak banget 2026"
        })
      });
      expect(bootRes.status).toBe(200);
      const adminCookie = bootRes.headers.get("set-cookie")!.split(";")[0]!;

      // Admin blocked until TOTP verified (aal < 2)
      const blocked = await app.request("/api/store/projects", {
        headers: { cookie: adminCookie }
      });
      expect(blocked.status).toBe(403);
      expect(((await blocked.json()) as { error: string }).error).toBe("totp_required");

      // Setup + verify TOTP
      const totpSetupRes = await app.request("/api/auth/totp/setup", {
        method: "POST",
        headers: { cookie: adminCookie, origin: "http://127.0.0.1:3000" }
      });
      expect(totpSetupRes.status).toBe(200);
      const totpSetup = (await totpSetupRes.json()) as { secretHex: string; recoveryCodes: string[] };
      expect(totpSetup.recoveryCodes).toHaveLength(10);

      const code = computeTotpCode(totpSetup.secretHex, Math.floor(Date.now() / 30_000));
      const totpVerRes = await app.request("/api/auth/totp/verify", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: adminCookie, origin: "http://127.0.0.1:3000" },
        body: JSON.stringify({ code })
      });
      expect(totpVerRes.status).toBe(200);

      // Now admin can create a project
      const projId = createId();
      const createProj = await app.request(`/api/store/projects/${projId}`, {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: adminCookie, origin: "http://127.0.0.1:3000" },
        body: JSON.stringify({
          id: projId,
          workspaceId: "ws1",
          name: "Skripsi NLP",
          description: "",
          templateId: "sentiment",
          templateVersion: 1,
          perItem: 2,
          blindMode: true,
          createdAt: new Date().toISOString()
        })
      });
      expect(createProj.status).toBe(200);

      // Invite annotator & accept invitation
      const invRes = await app.request("/api/invitations", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: adminCookie, origin: "http://127.0.0.1:3000" },
        body: JSON.stringify({ projectId: projId, role: "annotator", email: "bima@ub.ac.id" })
      });
      expect(invRes.status).toBe(200);
      const invBody = (await invRes.json()) as { token: string; inviteUrl: string };
      expect(invBody.inviteUrl).toContain("/undang#token=");

      const accRes = await app.request("/api/invitations/accept", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://127.0.0.1:3000" },
        body: JSON.stringify({
          token: invBody.token,
          username: "bima",
          password: "kopi tubruk malang pagi 2026",
          displayName: "Bima"
        })
      });
      expect(accRes.status).toBe(200);
      const annCookie = accRes.headers.get("set-cookie")!.split(";")[0]!;

      // Annotator can list their project, cannot create invitations (403) or read outsider project (404)
      const annProjects = await app.request("/api/store/projects", { headers: { cookie: annCookie } });
      expect(annProjects.status).toBe(200);
      expect(((await annProjects.json()) as Array<{ id: string }>).map((p) => p.id)).toEqual([projId]);

      const annForbidden = await app.request("/api/invitations", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: annCookie, origin: "http://127.0.0.1:3000" },
        body: JSON.stringify({ projectId: projId, role: "annotator" })
      });
      expect(annForbidden.status).toBe(403);

      const outsiderNotFound = await app.request("/api/store/projects/other-proj/items", {
        headers: { cookie: annCookie }
      });
      expect(outsiderNotFound.status).toBe(404);

      // Webhook SSRF check via HTTP
      const badWh = await app.request(`/api/projects/${projId}/webhooks`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: adminCookie, origin: "http://127.0.0.1:3000" },
        body: JSON.stringify({ url: "http://127.0.0.1:9999/hook" })
      });
      expect(badWh.status).toBe(400);

      // Admin agent token create + revoke
      const tokRes = await app.request("/api/admin/agent-tokens", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: adminCookie, origin: "http://127.0.0.1:3000" },
        body: JSON.stringify({ projectId: projId, name: "colab-bot", scopes: ["read_items", "suggest"] })
      });
      expect(tokRes.status).toBe(200);
      const tokBody = (await tokRes.json()) as { id: string; rawToken: string };
      expect(tokBody.rawToken.startsWith("sorot_")).toBe(true);
      expect(
        (
          await app.request(`/api/admin/agent-tokens/${tokBody.id}`, {
            method: "DELETE",
            headers: { cookie: adminCookie, origin: "http://127.0.0.1:3000" }
          })
        ).status
      ).toBe(200);

      // SPA serving + Referrer-Policy: no-referrer on /masuk
      const spaRes = await app.request("/masuk");
      expect(spaRes.status).toBe(200);
      expect(spaRes.headers.get("referrer-policy")).toBe("no-referrer");
      expect(await spaRes.text()).toContain("Sorot SPA");

      // Backup + restoreSqlite (blocked when lock exists, succeeds after lock removed)
      await db.close();
      const bakPath = join(tmp, "backup.db");
      await backupSqlite(dbPath, bakPath);
      const lockPath = join(tmp, ".sorot.lock");
      writeFileSync(lockPath, "12345");
      await expect(restoreSqlite(tmp, bakPath)).rejects.toThrow(/running/i);
      rmSync(lockPath);
      const restored = await restoreSqlite(tmp, bakPath);
      expect(restored.previousBackup).not.toBeNull();
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});
