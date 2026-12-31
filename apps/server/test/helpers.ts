import pg from "pg";
import { createId, type Role } from "@sorot/core";
import { createSorotApp } from "../src/app.js";
import { computeTotpCode, createAuthService } from "../src/auth/service.js";
import { runMigrations } from "../src/db/migrations.js";
import type { DbPort } from "../src/db/port.js";
import { openPostgresDb } from "../src/db/postgres.js";
import { openSqliteDb } from "../src/db/sqlite.js";
import type { FileStorePort } from "../src/files/port.js";

const adminUrl = process.env.SOROT_TEST_DATABASE_URL;
let seq = 0;

/** Postgres runs only when SOROT_TEST_DATABASE_URL names a throwaway server. */
export const TEST_DIALECTS: Array<"sqlite" | "postgres"> = adminUrl ? ["sqlite", "postgres"] : ["sqlite"];

export async function openTestDb(dialect: "sqlite" | "postgres"): Promise<DbPort> {
  if (dialect === "sqlite") {
    const db = openSqliteDb(":memory:");
    await runMigrations(db);
    return db;
  }
  // Worker threads share a pid, so the name also needs a random suffix.
  const name = `sorot_test_${process.pid}_${Date.now()}_${(seq += 1)}_${Math.random().toString(36).slice(2, 8)}`;
  const admin = async (sql: string) => {
    const client = new pg.Client({ connectionString: adminUrl });
    await client.connect();
    await client.query(sql);
    await client.end();
  };
  await admin(`CREATE DATABASE ${name}`);
  const url = new URL(adminUrl!);
  url.pathname = `/${name}`;
  const db = openPostgresDb(url.toString(), { max: 1 });
  await runMigrations(db);
  return {
    ...db,
    async close() {
      await db.close();
      await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    }
  };
}

export interface TestUser {
  id: string;
  call: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any; text: string }>;
  /** For requests that are not JSON, such as a file upload. */
  send: (path: string, init: RequestInit) => Promise<Response>;
}

export async function createTestServer(dialect: "sqlite" | "postgres", files?: FileStorePort) {
  const db = await openTestDb(dialect);
  const authConfig = { publicUrl: "http://127.0.0.1:3000", serverSecret: "test-only-secret-32-characters-min" };
  const auth = createAuthService(db, authConfig);
  const app = createSorotApp({ db, authConfig, ...(files ? { files } : {}) });

  const origin = "http://127.0.0.1:3000";
  const sendAs = (cookie: string) => async (path: string, init: RequestInit) =>
    app.request(path, { ...init, headers: { cookie, origin, ...(init.headers as Record<string, string> | undefined) } });

  const client = (cookie: string) => async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, {
      method,
      headers: { cookie, origin, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const text = await res.text();
    let parsed: any = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      // Not JSON (for example NDJSON exports).
    }
    return { status: res.status, body: parsed, text };
  };

  async function admin(username = "labadmin"): Promise<TestUser> {
    const setup = await auth.createAdminSetupToken();
    const res = await auth.redeemAdminSetupToken({
      token: setup.token,
      username,
      password: "kopi malang pagi enak banget 2026",
      deviceLabel: "test"
    });
    if (!res.ok) throw new Error(res.code);
    const call = client(`sorot_session=${res.sessionToken}`);
    const totp = await call("POST", "/api/auth/totp/setup");
    const code = computeTotpCode(totp.body.secretHex, Math.floor(Date.now() / 30_000));
    await call("POST", "/api/auth/totp/verify", { code });
    return { id: res.user.id, call, send: sendAs(`sorot_session=${res.sessionToken}`) };
  }

  async function member(projectId: string, role: Role, username: string): Promise<TestUser> {
    const inv = await auth.createInvitation({ projectId, email: null, role });
    const res = await auth.acceptInvitation({
      token: inv.token,
      username,
      password: "kopi tubruk malang pagi 2026",
      deviceLabel: "test"
    });
    if (!res.ok) throw new Error(res.code);
    const cookie = `sorot_session=${res.sessionToken}`;
    return { id: res.user.id, call: client(cookie), send: sendAs(cookie) };
  }

  return { db, app, auth, admin, member, close: () => db.close() };
}

export function projectBody(id = createId(), extra: Record<string, unknown> = {}) {
  return {
    id,
    workspaceId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
    name: "Uji",
    description: "",
    locale: "id",
    blindMode: true,
    annotatorsPerItem: 2,
    activeLabelSetVersion: 1,
    activeGuidelineVersion: 1,
    templateVersion: 1,
    createdAt: new Date().toISOString(),
    archivedAt: null,
    ...extra
  };
}

export function itemBody(projectId: string, id = createId()) {
  return {
    id,
    projectId,
    externalId: null,
    content: { text: "halo" },
    hash: "h",
    batch: "default",
    group: null,
    page: null,
    sourceRef: null,
    datasetTags: {},
    inAgreementSet: true,
    createdAt: new Date().toISOString()
  };
}

export function revisionBody(projectId: string, itemId: string, actorId: string, extra: Record<string, unknown> = {}) {
  const now = new Date().toISOString();
  return {
    id: createId(),
    projectId,
    itemId,
    actorId,
    parentId: null,
    kind: "submit",
    labelSetVersion: 1,
    guidelineVersion: 1,
    seconds: 1,
    payload: [{ type: "class", label: "rahasia" }],
    flags: [],
    submittedAt: now,
    createdAt: now,
    ...extra
  };
}
