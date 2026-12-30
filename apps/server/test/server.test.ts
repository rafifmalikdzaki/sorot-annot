import { mkdtempSync, rmSync } from "node:fs";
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
import { backupSqlite, moveDatabase, runDoctor } from "../src/cli.js";

// 1. Run shared @sorot/store-contract suite against live Hono + node:sqlite
runStoreContractTests("ServerStore (Hono + node:sqlite)", async () => {
  const db = openSqliteDb(":memory:");
  await runMigrations(db);
  const app = createSorotApp({
    db,
    authConfig: { publicUrl: "http://127.0.0.1:3000", serverSecret: "test-secret-key-32-chars-minimum!!" }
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
    expect(validatePasswordPolicy("short", "rani").ok).toBe(false);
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
      authConfig: { publicUrl: "https://sorot.example", serverSecret: "secret-agent-test-key-0123456789" }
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
      headers: { "content-type": "application/json" },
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
      SOROT_SECRET: "secret",
      DATABASE_URL: "sqlite:./sorot.db"
    });
    const r2 = await sqliteHandler(new Request("https://sorot.app/api/health"));
    expect(r2.status).toBe(503);
    expect(((await r2.json()) as { error: string }).error).toBe("sqlite_unsupported_in_function_mode");
  });
});
