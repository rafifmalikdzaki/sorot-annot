import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createLocalBytesSource } from "@sorot/sources";
import { validateTemplate } from "@sorot/template";
import { openSqliteDb } from "./db/sqlite.js";
import { openPostgresDb, postgresOptionsFromEnv } from "./db/postgres.js";
import { runMigrations } from "./db/migrations.js";
import { verifyLogChain } from "./audit.js";
import { createAuthService } from "./auth/service.js";
import { importPii, type PiiImportSplit } from "./verify/import.js";
import { loadOrCreateSecret, requireServerSecret } from "./node.js";
import type { DbPort } from "./db/port.js";

export interface DoctorCheck {
  name: string;
  status: "BERES" | "PERLU" | "INFO";
  detail: string;
}

export async function runDoctor(dataDir: string): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];
  const [maj, min] = process.versions.node.split(".").map(Number);
  checks.push({
    name: "Node.js",
    status: (maj ?? 0) > 22 || ((maj ?? 0) === 22 && (min ?? 0) >= 13) ? "BERES" : "PERLU",
    detail: `v${process.versions.node} (minimal >= 22.13)`
  });

  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  checks.push({
    name: "Data folder",
    status: existsSync(dataDir) ? "BERES" : "PERLU",
    detail: `${dataDir} writable`
  });

  const dbPath = join(dataDir, "sorot.db");
  if (existsSync(dbPath)) {
    const db = openSqliteDb(dbPath);
    const chain = await verifyLogChain(db);
    checks.push({
      name: "Activity hash chain",
      status: chain.ok ? "BERES" : "PERLU",
      detail: chain.ok ? `${chain.checked} rows verified` : `Broken at ${chain.brokenAtId}`
    });
    await db.close();
  } else {
    checks.push({ name: "Database", status: "INFO", detail: "Will be initialized on first start" });
  }

  checks.push({
    name: "SMTP email",
    status: process.env.SMTP_URL ? "BERES" : "INFO",
    detail: process.env.SMTP_URL
      ? "Configured (run test email before enabling invitations)"
      : "Not configured; password sign-in remains active"
  });

  checks.push({
    name: "HTTPS URL",
    status: process.env.SOROT_URL?.startsWith("https://") ? "BERES" : "INFO",
    detail: process.env.SOROT_URL ? "Configured (secret values redacted)" : "Defaults to http://127.0.0.1:3000"
  });

  const secretFile = join(dataDir, ".sorot-secret");
  const secret = process.env.SOROT_SECRET ?? (existsSync(secretFile) ? readFileSync(secretFile, "utf8").trim() : "");
  let secretOk = false;
  try {
    requireServerSecret(secret);
    secretOk = secret.length >= 32;
  } catch {
    secretOk = false;
  }
  checks.push({
    name: "Server secret",
    status: secretOk ? "BERES" : "PERLU",
    detail: secretOk ? "At least 32 characters" : "SOROT_SECRET must be at least 32 characters"
  });

  checks.push({
    name: "Admin 2FA",
    status: process.env.SOROT_ADMIN_2FA === "off" ? "PERLU" : "BERES",
    detail: process.env.SOROT_ADMIN_2FA === "off" ? "SOROT_ADMIN_2FA=off; a stolen admin password is enough" : "Authenticator required for admins"
  });

  const defaultKeys = process.env.S3_ACCESS_KEY === "sorot-rustfs" || process.env.S3_SECRET_KEY === "sorot-rustfs-change-me";
  checks.push({
    name: "Bucket keys",
    status: defaultKeys ? "PERLU" : "BERES",
    detail: defaultKeys ? "Default RustFS keys are still set" : "No published default bucket keys"
  });

  if (process.env.S3_ENDPOINT && process.env.S3_BUCKET) {
    try {
      const { createS3FileStore } = await import("./files/s3.js");
      const store = createS3FileStore({
        endpoint: process.env.S3_ENDPOINT,
        bucket: process.env.S3_BUCKET,
        accessKeyId: process.env.S3_ACCESS_KEY ?? "",
        secretAccessKey: process.env.S3_SECRET_KEY ?? ""
      });
      await store.ensureReady?.();
      checks.push({ name: "S3 storage", status: "BERES", detail: "Bucket reachable" });
    } catch (err) {
      checks.push({ name: "S3 storage", status: "PERLU", detail: err instanceof Error ? err.message : "unreachable" });
    }
  } else {
    checks.push({ name: "S3 storage", status: "INFO", detail: "Disk files in the data folder" });
  }

  return checks;
}

const MIGRATE_TABLES = [
  "workspaces",
  "projects",
  "members",
  "label_set_versions",
  "guideline_versions",
  "items",
  "assignments",
  "annotation_revisions",
  "decisions",
  "sample_field_revisions",
  "threads",
  "import_recipes",
  "quarantine_rows",
  "users",
  "sessions",
  "recovery_codes",
  "invitations",
  "agent_tokens",
  "agent_suggestions",
  "webhooks",
  "webhook_outbox",
  "activity_events"
];

/**
 * Copies every Sorot table atomically from src to an empty dst database
 * (SQLite <-> Postgres or SQLite <-> SQLite) and verifies the activity log hash chain afterward.
 */
export async function moveDatabase(src: DbPort, dst: DbPort): Promise<{ rowsMoved: number; chainOk: boolean }> {
  await runMigrations(dst);
  let rowsMoved = 0;

  await dst.tx(function* (q) {
    for (const table of MIGRATE_TABLES) {
      const existing = (yield q.get<{ c: number }>(`SELECT COUNT(*) as c FROM ${table}`)) as
        | { c: number }
        | undefined;
      if (Number(existing?.c ?? 0) > 0) {
        throw new Error(`Destination table "${table}" is not empty.`);
      }
    }
    return true;
  });

  for (const table of MIGRATE_TABLES) {
    const rows = await src.all<Record<string, unknown>>(`SELECT * FROM ${table}`);
    if (rows.length === 0) continue;
    const cols = Object.keys(rows[0]!);
    const placeholders = cols.map(() => "?").join(", ");
    await dst.tx(function* (q) {
      for (const row of rows) {
        yield q.run(
          `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`,
          cols.map((c) => (row[c] as string | number | null) ?? null)
        );
      }
      return rows.length;
    });
    rowsMoved += rows.length;
  }

  const verified = await verifyLogChain(dst);
  return { rowsMoved, chainOk: verified.ok };
}

export async function backupSqlite(srcPath: string, outPath: string): Promise<{ size: number }> {
  const db = openSqliteDb(srcPath);
  try {
    const safeOut = outPath.replaceAll("'", "''");
    await db.exec(`VACUUM INTO '${safeOut}';`);
    const backup = openSqliteDb(outPath);
    const integrity = await backup.get<{ integrity_check: string }>("PRAGMA integrity_check;");
    await backup.close();
    if (integrity?.integrity_check !== "ok") {
      throw new Error("Backup integrity check failed");
    }
    return { size: statSync(outPath).size };
  } finally {
    await db.close();
  }
}

export async function restoreSqlite(
  dataDir: string,
  backupPath: string
): Promise<{ previousBackup: string | null }> {
  if (!existsSync(backupPath)) {
    throw new Error(`Backup file not found: ${backupPath}`);
  }
  const lockFile = join(dataDir, ".sorot.lock");
  if (existsSync(lockFile)) {
    throw new Error("Refusing to restore while Sorot server is running (.sorot.lock present). Stop the server first.");
  }
  // Verify backup file integrity before touching live database
  const testDb = openSqliteDb(backupPath);
  try {
    const integrity = await testDb.get<{ integrity_check: string }>("PRAGMA integrity_check;");
    if (integrity?.integrity_check !== "ok") {
      throw new Error("Backup file failed SQLite integrity_check");
    }
  } finally {
    await testDb.close();
  }

  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const livePath = join(dataDir, "sorot.db");
  let previousBackup: string | null = null;
  if (existsSync(livePath)) {
    previousBackup = join(dataDir, `sorot.db.before-restore-${Date.now()}`);
    copyFileSync(livePath, previousBackup);
  }
  copyFileSync(backupPath, livePath);
  return { previousBackup };
}

async function openByArg(spec: string): Promise<DbPort> {
  if (/^postgres(ql)?:\/\//i.test(spec)) return openPostgresDb(spec, postgresOptionsFromEnv(process.env));
  return openSqliteDb(spec);
}

function openConfigured(dataDir: string): DbPort {
  if (process.env.DATABASE_URL) return openPostgresDb(process.env.DATABASE_URL, postgresOptionsFromEnv(process.env));
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  return openSqliteDb(join(dataDir, "sorot.db"));
}

async function readSplit(split: string, path: string): Promise<PiiImportSplit> {
  const source = createLocalBytesSource(path, readFileSync(path));
  const { rowCount } = await source.describe();
  if (!rowCount) throw new Error(`${path} has no rows.`);
  return { split, rows: await source.rows(0, rowCount) };
}

async function runImportPii(args: string[], dataDir: string) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      dataset: { type: "string" },
      revision: { type: "string" },
      name: { type: "string", default: "Indonesian PII" },
      overlap: { type: "string", default: "0.1" }
    }
  });
  const [train, test] = positionals;
  const overlap = Number(values.overlap);
  if (!train || !test || !values.dataset || !values.revision || !(overlap >= 0 && overlap <= 1)) {
    throw new Error(
      "Usage: sorot import-pii <train.parquet> <test.parquet> --dataset <owner/name> --revision <commit> [--name <project>] [--overlap 0.1]"
    );
  }
  // Test first: if checking stops early, the evaluation set is the part that is finished.
  const splits = [await readSplit("test", test), await readSplit("train", train)];
  const db = openConfigured(dataDir);
  try {
    await runMigrations(db);
    let shown = 0;
    const res = await importPii(db, splits, {
      projectName: values.name,
      dataset: values.dataset,
      revision: values.revision,
      overlap,
      onProgress: (done, total) => {
        if (done - shown < 5000 && done < total) return;
        shown = done;
        console.log(`${done} / ${total}`);
      }
    });
    console.log(
      `Project "${values.name}": ${res.added} rows added, ${res.alreadyThere} already there, ${res.doubleChecked} to be checked by two people.`
    );
  } finally {
    await db.close();
  }
}

async function main() {
  const [, , cmd, arg1, arg2] = process.argv;
  const dataDir = process.env.SOROT_DATA ?? join(process.cwd(), ".sorot-data");

  if (cmd === "doctor") {
    const checks = await runDoctor(dataDir);
    for (const c of checks) console.log(`[${c.status}] ${c.name}: ${c.detail}`);
    return;
  }
  if (cmd === "template" && arg1) {
    const res = validateTemplate(JSON.parse(readFileSync(arg1, "utf8")));
    if (!res.ok) {
      console.error(res.errors);
      process.exit(1);
    }
    console.log("Template valid.");
    return;
  }
  if (cmd === "backup") {
    const out = arg1 ?? join(dataDir, `backup-${Date.now()}.db`);
    const res = await backupSqlite(join(dataDir, "sorot.db"), out);
    const filesDir = join(dataDir, "files");
    if (existsSync(filesDir)) {
      const { cpSync } = await import("node:fs");
      cpSync(filesDir, `${out}.files`, { recursive: true });
    }
    console.log(`Backup OK (${res.size} bytes): ${out}\nReminder: .sorot-secret is NOT included in backups. For Postgres, run pg_dump separately.`);
    return;
  }
  if (cmd === "restore" && arg1) {
    const res = await restoreSqlite(dataDir, arg1);
    console.log(
      `Restored ${arg1} -> ${join(dataDir, "sorot.db")}${res.previousBackup ? ` (previous saved to ${res.previousBackup})` : ""}`
    );
    return;
  }
  if (cmd === "admin") {
    const secret = process.env.SOROT_SECRET ?? loadOrCreateSecret(dataDir);
    const publicUrl = process.env.SOROT_URL ?? `http://${process.env.HOST ?? "127.0.0.1"}:${process.env.PORT ?? "3000"}`;
    const db = openConfigured(dataDir);
    await runMigrations(db);
    const auth = createAuthService(db, { publicUrl, serverSecret: secret });
    const setup = await auth.createAdminSetupToken();
    await db.close();
    console.log(`One-time admin setup link (expires ${setup.expiresAt}):\n${setup.url}`);
    return;
  }
  if (cmd === "import-pii") {
    await runImportPii(process.argv.slice(3), dataDir);
    return;
  }
  if (cmd === "move" && arg1 && arg2) {
    const src = await openByArg(arg1);
    const dst = await openByArg(arg2);
    const res = await moveDatabase(src, dst);
    await src.close();
    await dst.close();
    console.log(`Moved ${res.rowsMoved} rows. Hash chain ok: ${res.chainOk}`);
    return;
  }
  if (cmd === "start") {
    const { startNodeServer } = await import("./node.js");
    await startNodeServer();
    return;
  }
  console.log("Usage: sorot <start|admin|doctor|backup [file]|restore <file>|move <src> <dst>|template <file>|import-pii <train> <test>>");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
