import type { DbPort } from "./port.js";

export const LATEST_SCHEMA_VERSION = 1;

interface Migration {
  version: number;
  name: string;
  sql: (dialect: "sqlite" | "postgres") => string[];
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: "initial_schema_and_append_only_triggers",
    sql(dialect) {
      const stmts = [
        `CREATE TABLE IF NOT EXISTS workspaces (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS projects (
          id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          data_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS members (
          id TEXT PRIMARY KEY,
          project_id TEXT,
          data_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS label_set_versions (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          version INTEGER NOT NULL,
          data_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS guideline_versions (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          version INTEGER NOT NULL,
          data_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS items (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          data_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS assignments (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          data_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS annotation_revisions (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          item_id TEXT NOT NULL,
          actor_id TEXT NOT NULL,
          parent_id TEXT,
          created_at TEXT NOT NULL,
          data_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS decisions (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          item_id TEXT NOT NULL,
          reviewer_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          data_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS sample_field_revisions (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          item_id TEXT NOT NULL,
          created_at TEXT NOT NULL,
          data_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS threads (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          item_id TEXT NOT NULL,
          data_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS import_recipes (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          version INTEGER NOT NULL,
          data_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS quarantine_rows (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          data_json TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          username TEXT UNIQUE,
          email TEXT UNIQUE,
          email_verified INTEGER NOT NULL DEFAULT 0,
          password_hash TEXT,
          role TEXT NOT NULL,
          totp_secret_enc TEXT,
          totp_enabled INTEGER NOT NULL DEFAULT 0,
          totp_last_step INTEGER,
          active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          token_hash TEXT UNIQUE NOT NULL,
          created_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          device_label TEXT NOT NULL,
          area_hint TEXT,
          auth_method TEXT NOT NULL,
          aal INTEGER NOT NULL,
          recent_auth_at TEXT NOT NULL,
          revoked_at TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS login_challenges (
          id TEXT PRIMARY KEY,
          email_hash TEXT NOT NULL,
          token_hash TEXT UNIQUE NOT NULL,
          code_hash TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          expires_at TEXT NOT NULL,
          used_at TEXT,
          device_label TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS rate_counters (
          key TEXT PRIMARY KEY,
          count INTEGER NOT NULL,
          window_start TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS recovery_codes (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          code_hash TEXT NOT NULL,
          used_at TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS invitations (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          email TEXT,
          role TEXT NOT NULL,
          token_hash TEXT UNIQUE NOT NULL,
          expires_at TEXT NOT NULL,
          accepted_at TEXT,
          revoked_at TEXT,
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS agent_tokens (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          name TEXT NOT NULL,
          token_hash TEXT UNIQUE NOT NULL,
          scopes_json TEXT NOT NULL,
          expires_at TEXT NOT NULL,
          revoked_at TEXT,
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS agent_suggestions (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          item_id TEXT NOT NULL,
          agent_token_id TEXT NOT NULL,
          item_hash TEXT NOT NULL,
          guideline_version INTEGER NOT NULL,
          data_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS webhooks (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          url TEXT NOT NULL,
          secret TEXT NOT NULL,
          events_json TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS webhook_outbox (
          id TEXT PRIMARY KEY,
          webhook_id TEXT NOT NULL,
          event TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          next_attempt_at TEXT NOT NULL,
          status TEXT NOT NULL,
          last_error TEXT,
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS activity_events (
          id TEXT PRIMARY KEY,
          at TEXT NOT NULL,
          actor_id TEXT,
          actor_label TEXT NOT NULL,
          actor_role TEXT,
          category TEXT NOT NULL,
          action TEXT NOT NULL,
          target_type TEXT,
          target_id TEXT,
          project_id TEXT,
          result TEXT NOT NULL,
          reason TEXT,
          session_id TEXT,
          device_label TEXT,
          network_prefix TEXT,
          network_hash TEXT,
          area_hint TEXT,
          request_id TEXT,
          prev_hash TEXT NOT NULL,
          hash TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS auth_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )`
      ];

      // Append-only triggers protecting revisions, decisions, and activity_events in BOTH dialects
      const immutableTables = ["annotation_revisions", "decisions", "activity_events"];
      if (dialect === "sqlite") {
        for (const tbl of immutableTables) {
          stmts.push(
            `CREATE TRIGGER IF NOT EXISTS trg_${tbl}_no_update BEFORE UPDATE ON ${tbl} BEGIN SELECT RAISE(ABORT, '${tbl} is append-only'); END`,
            `CREATE TRIGGER IF NOT EXISTS trg_${tbl}_no_delete BEFORE DELETE ON ${tbl} BEGIN SELECT RAISE(ABORT, '${tbl} is append-only'); END`
          );
        }
      } else {
        stmts.push(
          `CREATE OR REPLACE FUNCTION sorot_forbid_mutation() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END; $$ LANGUAGE plpgsql`
        );
        for (const tbl of immutableTables) {
          stmts.push(
            `DROP TRIGGER IF EXISTS trg_${tbl}_no_update ON ${tbl}`,
            `CREATE TRIGGER trg_${tbl}_no_update BEFORE UPDATE ON ${tbl} FOR EACH ROW EXECUTE FUNCTION sorot_forbid_mutation()`,
            `DROP TRIGGER IF EXISTS trg_${tbl}_no_delete ON ${tbl}`,
            `CREATE TRIGGER trg_${tbl}_no_delete BEFORE DELETE ON ${tbl} FOR EACH ROW EXECUTE FUNCTION sorot_forbid_mutation()`
          );
        }
      }

      return stmts;
    }
  }
];

export async function runMigrations(db: DbPort): Promise<number> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`);

  const applied = await db.all<{ version: number }>(
    "SELECT version FROM schema_migrations ORDER BY version"
  );
  const maxApplied = applied.reduce((m, r) => Math.max(m, Number(r.version)), 0);
  if (maxApplied > LATEST_SCHEMA_VERSION) {
    throw new Error(
      `Database schema version ${maxApplied} is newer than this Sorot build (${LATEST_SCHEMA_VERSION}). Upgrade Sorot first.`
    );
  }

  for (const mig of MIGRATIONS) {
    if (applied.some((a) => Number(a.version) === mig.version)) continue;
    await db.tx(function* (q) {
      const statements = mig.sql(db.dialect);
      for (const s of statements) {
        yield q.run(s);
      }
      yield q.run(
        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
        [mig.version, mig.name, new Date().toISOString()]
      );
      return mig.version;
    });
  }

  return LATEST_SCHEMA_VERSION;
}
