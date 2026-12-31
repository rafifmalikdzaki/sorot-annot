import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbPort } from "../src/db/port.js";
import { openPostgresDb } from "../src/db/postgres.js";
import { runMigrations } from "../src/db/migrations.js";
import { recordActivity, verifyLogChain } from "../src/audit.js";
import { createSorotApp } from "../src/app.js";
import { createAuthService } from "../src/auth/service.js";
import { importPii } from "../src/verify/import.js";

// Opt-in: SOROT_TEST_DATABASE_URL must point at a throwaway Postgres server.
const adminUrl = process.env.SOROT_TEST_DATABASE_URL;

describe.skipIf(!adminUrl)("Postgres integration", () => {
  const dbName = `sorot_test_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let db: DbPort;
  let dbUrl: string;

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    dbUrl = url.toString();
    db = openPostgresDb(dbUrl);
    await runMigrations(db);
  });

  afterAll(async () => {
    await db?.close();
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  it("keeps one unbroken activity chain under concurrent writes", async () => {
    await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        recordActivity(
          db,
          {
            actorId: `u${i}`,
            actorLabel: `u${i}`,
            actorRole: "reviewer",
            category: "annotation",
            action: "revision.submitted",
            result: "ok"
          },
          "test-key"
        )
      )
    );
    expect(await verifyLogChain(db)).toEqual({ ok: true, checked: 12, brokenAtId: null });
  });

  it("enables row level security on every table", async () => {
    const open = await db.all<{ relname: string }>(
      `SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = current_schema() AND c.relkind = 'r' AND NOT c.relrowsecurity`
    );
    expect(open).toEqual([]);
  });

  it("never gives a row to more reviewers than it needs when servers claim at once", async () => {
    const rows = Array.from({ length: 60 }, (_, i) => ({
      record_id: `r${i}`, text: `Halo Sari ${i}`, masked_text: `Halo [PERSON] ${i}`,
      entities: [{ start: 5, end: 9, label: "PERSON", text: "Sari", action: "mask" }], hard_negatives: []
    }));
    const { projectId } = await importPii(db, [{ split: "test", rows }], {
      projectName: "Bersamaan", dataset: "example/pii", revision: "1", overlap: 0.2
    });
    const authConfig = { publicUrl: "http://127.0.0.1:3000", serverSecret: "test-only-secret-32-characters-min" };
    const auth = createAuthService(db, authConfig);
    const cookies: string[] = [];
    for (let i = 0; i < 10; i += 1) {
      const { token } = await auth.createInvitation({ projectId, email: null, role: "reviewer" });
      const res = await auth.acceptInvitation({
        token, username: `serentak${i}`, password: "kopi tubruk malang pagi 2026", deviceLabel: "test"
      });
      if (!res.ok) throw new Error(res.code);
      cookies.push(`sorot_session=${res.sessionToken}`);
    }
    // One connection pool per reviewer, like separate serverless instances.
    const pools = cookies.map(() => openPostgresDb(dbUrl, { max: 1 }));
    try {
      const send = (path: string, body: (i: number) => unknown) =>
        Promise.all(
          pools.map((pool, i) =>
            createSorotApp({ db: pool, authConfig }).request(`/api/verify/${projectId}${path}`, {
              method: "POST",
              headers: { cookie: cookies[i]!, origin: "http://127.0.0.1:3000", "content-type": "application/json" },
              body: JSON.stringify(body(i))
            })
          )
        );
      expect((await send("/next", () => ({ claim: true }))).map((r) => r.status)).toEqual(Array(10).fill(200));
      expect((await send("/labels", (i) => ({ name: `LABEL_${"ABCDEFGHIJ"[i]}` }))).map((r) => r.status)).toEqual(Array(10).fill(200));
    } finally {
      await Promise.all(pools.map((p) => p.close()));
    }
    const over = await db.all(
      `SELECT i.id FROM items i JOIN assignments a ON a.item_id = i.id WHERE i.project_id = ?
       GROUP BY i.id, i.slots HAVING COUNT(*) > i.slots`,
      [projectId]
    );
    expect(over).toEqual([]);
    const claimed = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM assignments WHERE project_id = ?", [projectId]);
    expect(Number(claimed?.n)).toBe(72); // 60 rows, 12 of them needed twice.
    const versions = await db.all<{ version: number }>("SELECT version FROM label_set_versions WHERE project_id = ? ORDER BY version", [projectId]);
    expect(versions.map((v) => Number(v.version))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  }, 30_000);
});
