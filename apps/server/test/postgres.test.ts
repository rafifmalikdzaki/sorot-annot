import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbPort } from "../src/db/port.js";
import { openPostgresDb } from "../src/db/postgres.js";
import { runMigrations } from "../src/db/migrations.js";
import { recordActivity, verifyLogChain } from "../src/audit.js";

// Opt-in: SOROT_TEST_DATABASE_URL must point at a throwaway Postgres server.
const adminUrl = process.env.SOROT_TEST_DATABASE_URL;

describe.skipIf(!adminUrl)("Postgres integration", () => {
  const dbName = `sorot_test_${process.pid}_${Date.now()}`;
  let db: DbPort;

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: adminUrl });
    await admin.connect();
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    const url = new URL(adminUrl!);
    url.pathname = `/${dbName}`;
    db = openPostgresDb(url.toString());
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
});
