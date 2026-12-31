import { readWelcome } from "./welcome.js";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { openSqliteDb } from "./db/sqlite.js";
import { openPostgresDb, postgresOptionsFromEnv } from "./db/postgres.js";
import { runMigrations } from "./db/migrations.js";
import { createDiskFileStore } from "./files/disk.js";
import { createS3FileStore } from "./files/s3.js";
import { createAuthService, createNodemailerSender } from "./auth/service.js";
import { createSorotApp } from "./app.js";
import { dispatchPendingWebhooks } from "./webhooks.js";

export function requireServerSecret(secret: string): string {
  if (secret.length < 32) {
    throw new Error("SOROT_SECRET must be at least 32 characters");
  }
  return secret;
}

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

export function resolveWebDistDir(): string | undefined {
  if (process.env.SOROT_WEB_DIR && existsSync(process.env.SOROT_WEB_DIR)) {
    return resolve(process.env.SOROT_WEB_DIR);
  }
  const candidates = [
    resolve(import.meta.dirname, "../../web/dist"),
    resolve(process.cwd(), "apps/web/dist")
  ];
  for (const c of candidates) {
    if (existsSync(join(c, "index.html"))) return c;
  }
  return undefined;
}

export async function startNodeServer() {
  const dataDir = process.env.SOROT_DATA ?? join(process.cwd(), ".sorot-data");
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const secret = requireServerSecret(process.env.SOROT_SECRET ?? loadOrCreateSecret(dataDir));
  const host = process.env.HOST ?? "127.0.0.1";
  const port = Number(process.env.PORT ?? "3000");
  const publicUrl = process.env.SOROT_URL ?? `http://${host}:${port}`;

  const lockFile = join(dataDir, ".sorot.lock");
  writeFileSync(lockFile, String(process.pid), { mode: 0o600 });
  const cleanupLock = () => {
    try {
      if (existsSync(lockFile)) rmSync(lockFile);
    } catch {
      // Ignore cleanup errors on exit
    }
  };
  process.on("exit", cleanupLock);
  process.on("SIGINT", () => {
    cleanupLock();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    cleanupLock();
    process.exit(0);
  });

  const db = process.env.DATABASE_URL
    ? openPostgresDb(process.env.DATABASE_URL, postgresOptionsFromEnv(process.env))
    : openSqliteDb(join(dataDir, "sorot.db"));
  await runMigrations(db);

  const files =
    process.env.S3_ENDPOINT && process.env.S3_BUCKET
      ? createS3FileStore({
          endpoint: process.env.S3_ENDPOINT,
          bucket: process.env.S3_BUCKET,
          accessKeyId: process.env.S3_ACCESS_KEY ?? "",
          secretAccessKey: process.env.S3_SECRET_KEY ?? "",
          ...(process.env.S3_REGION ? { region: process.env.S3_REGION } : {})
        })
      : createDiskFileStore(join(dataDir, "files"));
  await files.ensureReady?.();

  const mailSender =
    process.env.SMTP_URL && process.env.MAIL_FROM
      ? createNodemailerSender(process.env.SMTP_URL, process.env.MAIL_FROM)
      : null;

  const authConfig = {
    publicUrl,
    serverSecret: secret,
    mailSender,
    adminSecondStep: process.env.SOROT_ADMIN_2FA !== "off",
    ...(process.env.SOROT_ALLOWED_DOMAINS
      ? { allowedDomains: process.env.SOROT_ALLOWED_DOMAINS.split(",").map((d) => d.trim()).filter(Boolean) }
      : {})
  };

  const auth = createAuthService(db, authConfig);
  if (!(await auth.hasAnyAdmin())) {
    const setup = await auth.createAdminSetupToken();
    console.log("\n=== Sorot First-Time Admin Setup (valid for 1 hour, single-use) ===");
    console.log(`Open: ${setup.url}`);
    console.log("===================================================================\n");
  }

  const corsOrigins = (process.env.SOROT_CORS_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const staticDir = resolveWebDistDir();
  const app = createSorotApp({
    welcome: readWelcome(process.env.SOROT_WELCOME),
    db,
    files,
    authConfig,
    ...(corsOrigins.length > 0 ? { corsOrigins } : {}),
    ...(staticDir ? { staticDir } : {})
  });

  const server = serve({ fetch: app.fetch, hostname: host, port }, () => {
    console.log(
      `Sorot server listening at ${publicUrl} (db: ${db.dialect}, files: ${files.kind}, ui: ${staticDir ? "bundled" : "api-only"})`
    );
  });
  const pump = setInterval(() => {
    void db.all<{ id: string }>("SELECT id FROM jobs WHERE status = 'running' LIMIT 8").then(async (jobs) => {
      for (const job of jobs) {
        await app.request(`/api/jobs/${job.id}/step`, {
          method: "POST",
          headers: { "x-sorot-job": secret, origin: new URL(publicUrl).origin }
        });
      }
      void dispatchPendingWebhooks(db).catch((err: unknown) => console.error("Webhook dispatch failed:", err));
    }).catch((err: unknown) => console.error("Job pump failed:", err));
  }, 1500);
  const shutdown = async () => {
    clearInterval(pump);
    server.close();
    await db.close();
    cleanupLock();
    process.exit(0);
  };
  process.removeAllListeners("SIGINT");
  process.removeAllListeners("SIGTERM");
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

if (import.meta.url === `file://${process.argv[1]}`) {
  void startNodeServer();
}
