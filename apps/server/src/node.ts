import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { openSqliteDb } from "./db/sqlite.js";
import { openPostgresDb } from "./db/postgres.js";
import { runMigrations } from "./db/migrations.js";
import { createDiskFileStore } from "./files/disk.js";
import { createNodemailerSender } from "./auth/service.js";
import { createSorotApp } from "./app.js";

export function loadOrCreateSecret(dataDir: string): string {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dataDir, 0o700);
  } catch {
    // Ignore on filesystems without POSIX chmod
  }
  const secretFile = join(dataDir, ".sorot-secret");
  if (existsSync(secretFile)) return readFileSync(secretFile, "utf8").trim();
  const created = randomBytes(32).toString("base64url");
  writeFileSync(secretFile, created, { mode: 0o600 });
  return created;
}

export async function startNodeServer() {
  const dataDir = process.env.SOROT_DATA ?? join(process.cwd(), ".sorot-data");
  const secret = process.env.SOROT_SECRET ?? loadOrCreateSecret(dataDir);
  const host = process.env.HOST ?? "127.0.0.1";
  const port = Number(process.env.PORT ?? "3000");
  const publicUrl = process.env.SOROT_URL ?? `http://${host}:${port}`;

  const db = process.env.DATABASE_URL
    ? openPostgresDb(process.env.DATABASE_URL)
    : openSqliteDb(join(dataDir, "sorot.db"));
  await runMigrations(db);

  const files = createDiskFileStore(join(dataDir, "files"));
  const mailSender =
    process.env.SMTP_URL && process.env.MAIL_FROM
      ? createNodemailerSender(process.env.SMTP_URL, process.env.MAIL_FROM)
      : null;

  const app = createSorotApp({
    db,
    files,
    authConfig: { publicUrl, serverSecret: secret, mailSender }
  });

  serve({ fetch: app.fetch, hostname: host, port });
  console.log(`Sorot server listening at ${publicUrl} (db: ${db.dialect})`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  void startNodeServer();
}
