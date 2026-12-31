import type { DbPort } from "./port.js";


interface Migration {
  version: number;
  name: string;
  sql: (dialect: "sqlite" | "postgres") => string[];
}

type Dialect = "sqlite" | "postgres";

function dropGuard(table: string, dialect: Dialect): string[] {
  const on = dialect === "postgres" ? ` ON ${table}` : "";
  return ["update", "delete"].map((op) => `DROP TRIGGER IF EXISTS trg_${table}_no_${op}${on}`);
}

function createGuard(table: string, dialect: Dialect): string[] {
  return ["update", "delete"].map((op) =>
    dialect === "sqlite"
      ? `CREATE TRIGGER trg_${table}_no_${op} BEFORE ${op.toUpperCase()} ON ${table} BEGIN SELECT RAISE(ABORT, '${table} is append-only'); END`
      : `CREATE TRIGGER trg_${table}_no_${op} BEFORE ${op.toUpperCase()} ON ${table} FOR EACH ROW EXECUTE FUNCTION sorot_forbid_mutation()`
  );
}

const ALL_TABLES = [
  "schema_migrations",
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
  "login_challenges",
  "rate_counters",
  "recovery_codes",
  "invitations",
  "agent_tokens",
  "agent_suggestions",
  "webhooks",
  "webhook_outbox",
  "activity_events",
  "auth_meta",
  "search_rows",
  "gold_results",
  "passkeys",
  "passkey_challenges"
];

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
      if (dialect === "postgres") {
        stmts.push(
          `CREATE OR REPLACE FUNCTION sorot_forbid_mutation() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION '% is append-only', TG_TABLE_NAME; END; $$ LANGUAGE plpgsql`
        );
      }
      for (const tbl of immutableTables) {
        stmts.push(...dropGuard(tbl, dialect), ...createGuard(tbl, dialect));
      }

      return stmts;
    }
  },
  {
    version: 2,
    name: "query_columns_indexes_and_postgres_rls",
    sql(dialect) {
      const stmts = [
        "ALTER TABLE items ADD COLUMN external_id TEXT",
        "ALTER TABLE items ADD COLUMN position INTEGER",
        "ALTER TABLE items ADD COLUMN slots INTEGER NOT NULL DEFAULT 1",
        "ALTER TABLE assignments ADD COLUMN item_id TEXT",
        "ALTER TABLE assignments ADD COLUMN annotator_id TEXT",
        "ALTER TABLE annotation_revisions ADD COLUMN submitted INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE annotation_revisions ADD COLUMN outcome TEXT",
        "ALTER TABLE annotation_revisions ADD COLUMN answer_key TEXT",
        "ALTER TABLE decisions ADD COLUMN action TEXT",
        // Backfill the new column on existing history; the append-only guard is restored right after.
        ...dropGuard("annotation_revisions", dialect),
        `UPDATE annotation_revisions SET submitted = 1 WHERE data_json NOT LIKE '%"submittedAt":null%'`,
        ...createGuard("annotation_revisions", dialect),
        dialect === "sqlite"
          ? "UPDATE assignments SET item_id = json_extract(data_json, '$.itemId'), annotator_id = json_extract(data_json, '$.annotatorId')"
          : "UPDATE assignments SET item_id = data_json::jsonb->>'itemId', annotator_id = data_json::jsonb->>'annotatorId'",
        "CREATE UNIQUE INDEX idx_items_external ON items (project_id, external_id)",
        "CREATE INDEX idx_items_position ON items (project_id, position)",
        "CREATE UNIQUE INDEX idx_assignments_item ON assignments (item_id, annotator_id)",
        "CREATE INDEX idx_assignments_person ON assignments (project_id, annotator_id)",
        "CREATE INDEX idx_revisions_item ON annotation_revisions (item_id, actor_id, created_at)",
        "CREATE INDEX idx_revisions_project ON annotation_revisions (project_id, created_at)",
        "CREATE INDEX idx_decisions_item ON decisions (item_id, created_at)",
        "CREATE INDEX idx_decisions_project ON decisions (project_id, created_at)",
        "CREATE INDEX idx_threads_project ON threads (project_id, item_id)",
        "CREATE INDEX idx_members_project ON members (project_id)",
        "CREATE INDEX idx_activity_prev ON activity_events (prev_hash)",
        "CREATE INDEX idx_activity_at ON activity_events (at)"
      ];
      if (dialect === "postgres") {
        // Hosted Postgres (e.g. Supabase) may publish this schema over a REST API.
        // RLS with no policies denies everyone except the owner role Sorot connects as.
        for (const table of ALL_TABLES) {
          stmts.push(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
        }
        stmts.push(
          `DO $$ DECLARE r TEXT; t TEXT; BEGIN
            FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
                FOREACH t IN ARRAY ARRAY[${ALL_TABLES.map((t) => `'${t}'`).join(", ")}] LOOP
                  EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
                END LOOP;
              END IF;
            END LOOP;
          END $$`
        );
      }
      return stmts;
    }
  },
  {
    version: 3,
    name: "sign_in_email_receives_codes",
    sql() {
      return [
        `UPDATE users SET email = username WHERE email IS NULL AND username LIKE '%_@_%._%'
         AND NOT EXISTS (SELECT 1 FROM users o WHERE o.email = users.username)`
      ];
    }
  },
  {
    version: 4,
    name: "item_split_column",
    sql() {
      return [
        "ALTER TABLE items ADD COLUMN split TEXT",
        `UPDATE items SET split = CASE WHEN data_json LIKE '%"batch":"test"%' THEN 'test' ELSE 'train' END WHERE split IS NULL`,
        "CREATE INDEX idx_items_split ON items (project_id, split)"
      ];
    }
  },
  {
    version: 5,
    name: "item_search_text",
    sql(dialect) {
      const text =
        dialect === "sqlite"
          ? "lower(COALESCE(external_id, '') || ' ' || COALESCE(json_extract(data_json, '$.content.text'), ''))"
          : "lower(COALESCE(external_id, '') || ' ' || COALESCE(data_json::jsonb -> 'content' ->> 'text', ''))";
      const stmts = [
        "ALTER TABLE items ADD COLUMN search_text TEXT",
        `UPDATE items SET search_text = ${text} WHERE search_text IS NULL`
      ];
      if (dialect === "postgres") {
        stmts.push(`DO $$ BEGIN
          CREATE EXTENSION IF NOT EXISTS pg_trgm;
          CREATE INDEX IF NOT EXISTS idx_items_search_trgm ON items USING gin (search_text gin_trgm_ops);
        EXCEPTION WHEN OTHERS THEN
          NULL;
        END $$`);
      }
      return stmts;
    }
  },
  {
    version: 6,
    name: "queues_gold_and_jobs",
    sql(dialect) {
      const stmts = [
        `UPDATE items SET position = (
           SELECT COUNT(*) FROM items AS earlier
           WHERE earlier.project_id = items.project_id AND earlier.id <= items.id
         ) - 1 WHERE position IS NULL`,
        `CREATE TABLE IF NOT EXISTS gold_keys (
          project_id TEXT NOT NULL,
          item_id TEXT NOT NULL,
          created_by TEXT NOT NULL,
          data_json TEXT NOT NULL,
          PRIMARY KEY (project_id, item_id)
        )`,
        `CREATE TABLE IF NOT EXISTS jobs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          status TEXT NOT NULL,
          cursor INTEGER NOT NULL DEFAULT 0,
          total INTEGER NOT NULL DEFAULT 0,
          data_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`,
        "CREATE INDEX IF NOT EXISTS idx_jobs_project ON jobs (project_id, created_at)"
      ];
      if (dialect === "postgres") {
        for (const table of ["gold_keys", "jobs"]) {
          stmts.push(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
        }
        stmts.push(
          `DO $$ DECLARE r TEXT; t TEXT; BEGIN
            FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
                FOREACH t IN ARRAY ARRAY['gold_keys', 'jobs'] LOOP
                  EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
                END LOOP;
              END IF;
            END LOOP;
          END $$`
        );
      }
      return stmts;
    }
  },
  {
    version: 7,
    name: "gold_and_jobs_postgres_rls",
    sql(dialect) {
      if (dialect !== "postgres") return [];
      const stmts: string[] = [];
      for (const table of ["gold_keys", "jobs"]) {
        stmts.push(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
      }
      stmts.push(
        `DO $$ DECLARE r TEXT; t TEXT; BEGIN
          FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
              FOREACH t IN ARRAY ARRAY['gold_keys', 'jobs'] LOOP
                EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
              END LOOP;
            END IF;
          END LOOP;
        END $$`
      );
      return stmts;
    }
  },
  {
    version: 8,
    name: "item_row_state_and_dataset_sources",
    sql(dialect) {
      const stmts = [
        "ALTER TABLE items ADD COLUMN row_state TEXT",
        "CREATE INDEX IF NOT EXISTS idx_items_state ON items (project_id, row_state)",
        `CREATE TABLE IF NOT EXISTS dataset_sources (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          data_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`,
        "CREATE INDEX IF NOT EXISTS idx_dataset_sources_project ON dataset_sources (project_id)",
        `CREATE TABLE IF NOT EXISTS dataset_files (
          id TEXT PRIMARY KEY,
          source_id TEXT NOT NULL,
          project_id TEXT NOT NULL,
          object_key TEXT NOT NULL,
          byte_size INTEGER NOT NULL,
          row_count INTEGER NOT NULL,
          row_groups_json TEXT NOT NULL
        )`,
        "CREATE INDEX IF NOT EXISTS idx_dataset_files_source ON dataset_files (source_id)"
      ];
      if (dialect === "postgres") {
        for (const table of ["dataset_sources", "dataset_files"]) {
          stmts.push(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`);
        }
        stmts.push(
          `DO $$ DECLARE r TEXT; t TEXT; BEGIN
            FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
                FOREACH t IN ARRAY ARRAY['dataset_sources', 'dataset_files'] LOOP
                  EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r);
                END LOOP;
              END IF;
            END LOOP;
          END $$`
        );
      }
      return stmts;
    }
  },
  {
    version: 9,
    name: "search_rows_and_claim_cursor",
    sql(dialect) {
      const stmts = [
        `CREATE TABLE IF NOT EXISTS search_rows (
          project_id TEXT NOT NULL,
          source_id TEXT NOT NULL,
          row_index INTEGER NOT NULL,
          text TEXT NOT NULL,
          PRIMARY KEY (project_id, row_index)
        )`,
        "CREATE INDEX IF NOT EXISTS idx_search_rows_text ON search_rows (project_id, text)",
        dialect === "postgres"
          ? "ALTER TABLE dataset_sources ADD COLUMN IF NOT EXISTS claim_cursor INTEGER NOT NULL DEFAULT 0"
          : "ALTER TABLE dataset_sources ADD COLUMN claim_cursor INTEGER NOT NULL DEFAULT 0"
      ];
      if (dialect === "postgres") {
        stmts.push("ALTER TABLE search_rows ENABLE ROW LEVEL SECURITY");
        stmts.push(
          `DO $$ DECLARE r TEXT; BEGIN
            FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
                EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', 'search_rows', r);
              END IF;
            END LOOP;
          END $$`
        );
      }
      return stmts;
    }
  },
  {
    version: 10,
    name: "gold_results",
    sql(dialect) {
      const stmts = [
        `CREATE TABLE IF NOT EXISTS gold_results (
          project_id TEXT NOT NULL,
          item_id TEXT NOT NULL,
          actor_id TEXT NOT NULL,
          score REAL NOT NULL,
          ok INTEGER NOT NULL,
          created_at TEXT NOT NULL,
          PRIMARY KEY (project_id, item_id, actor_id)
        )`
      ];
      if (dialect === "postgres") {
        stmts.push("ALTER TABLE gold_results ENABLE ROW LEVEL SECURITY");
        stmts.push(
          `DO $$ DECLARE r TEXT; BEGIN
            FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
                EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', 'gold_results', r);
              END IF;
            END LOOP;
          END $$`
        );
      }
      return stmts;
    }
  },
  {
    version: 11,
    name: "passkeys",
    sql(dialect) {
      const stmts = [
        `CREATE TABLE IF NOT EXISTS passkeys (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          public_key TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`,
        `CREATE TABLE IF NOT EXISTS passkey_challenges (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          challenge TEXT NOT NULL,
          expires_at TEXT NOT NULL
        )`
      ];
      if (dialect === "postgres") {
        stmts.push("ALTER TABLE passkeys ENABLE ROW LEVEL SECURITY");
        stmts.push("ALTER TABLE passkey_challenges ENABLE ROW LEVEL SECURITY");
        stmts.push(
          `DO $$ DECLARE r TEXT; BEGIN
            FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
              IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
                EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', 'passkeys', r);
                EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', 'passkey_challenges', r);
              END IF;
            END LOOP;
          END $$`
        );
      }
      return stmts;
    }
  }
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]!.version;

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
      // Another instance may have migrated while this one waited for the lock.
      const done = (yield q.get("SELECT version FROM schema_migrations WHERE version = ?", [
        mig.version
      ])) as unknown;
      if (done) return mig.version;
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
