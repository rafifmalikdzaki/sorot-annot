import pg from "pg";
import { toPostgresPlaceholders, type AsyncTxQuery, type DbPort, type SqlParam } from "./port.js";

const ADVISORY_LOCK_KEY = 73849201;

export interface PostgresOptions {
  max?: number;
  /** Require TLS with certificate verification. */
  ssl?: boolean;
  ca?: string;
}

/** DATABASE_SSL=require|disable; DATABASE_CA_CERT holds a PEM certificate (Supabase uses its own CA). */
export function postgresOptionsFromEnv(
  env: Record<string, string | undefined>,
  defaults: PostgresOptions = {}
): PostgresOptions {
  const ca = env.DATABASE_CA_CERT?.replaceAll("\\n", "\n");
  const ssl =
    env.DATABASE_SSL === "disable" ? false : env.DATABASE_SSL === "require" || Boolean(ca) || defaults.ssl === true;
  return { ...defaults, ssl, ...(ca ? { ca } : {}) };
}

/**
 * Plain Postgres 14+ driver using `pg` with zero provider-specific extensions or RLS.
 * Uses transaction-scoped advisory locks (`pg_advisory_xact_lock`) so it remains safe behind poolers.
 */
export function openPostgresDb(connectionString: string, options: PostgresOptions = {}): DbPort {
  const url = new URL(connectionString);
  if (options.ssl) {
    // pg lets URL parameters override the ssl option, so keep certificate checks authoritative.
    for (const key of ["sslmode", "sslrootcert", "sslcert", "sslkey", "uselibpqcompat"]) {
      url.searchParams.delete(key);
    }
  }
  const pool = new pg.Pool({
    connectionString: url.toString(),
    ...(options.max ? { max: options.max } : {}),
    ...(options.ssl ? { ssl: { rejectUnauthorized: true, ...(options.ca ? { ca: options.ca } : {}) } } : {})
  });
  // Poolers drop idle connections; without a listener that would crash the process.
  pool.on("error", (err) => console.error(`Postgres idle connection error: ${err.message}`));

  return {
    dialect: "postgres",
    async get<T>(sql: string, params: readonly SqlParam[] = []) {
      const res = await pool.query(toPostgresPlaceholders(sql), [...params]);
      return res.rows[0] as T | undefined;
    },
    async all<T>(sql: string, params: readonly SqlParam[] = []) {
      const res = await pool.query(toPostgresPlaceholders(sql), [...params]);
      return res.rows as T[];
    },
    async run(sql: string, params: readonly SqlParam[] = []) {
      const res = await pool.query(toPostgresPlaceholders(sql), [...params]);
      return { changes: res.rowCount ?? 0 };
    },
    async exec(sql: string) {
      await pool.query(sql);
    },
    async tx<T>(fn: (q: AsyncTxQuery) => Generator<Promise<unknown>, T, unknown>): Promise<T> {
      const client = await pool.connect();
      const q: AsyncTxQuery = {
        async get<R>(sql: string, params: readonly SqlParam[] = []) {
          const res = await client.query(toPostgresPlaceholders(sql), [...params]);
          return res.rows[0] as R | undefined;
        },
        async all<R>(sql: string, params: readonly SqlParam[] = []) {
          const res = await client.query(toPostgresPlaceholders(sql), [...params]);
          return res.rows as R[];
        },
        async run(sql: string, params: readonly SqlParam[] = []) {
          const res = await client.query(toPostgresPlaceholders(sql), [...params]);
          return { changes: res.rowCount ?? 0 };
        }
      };

      await client.query("BEGIN");
      try {
        await client.query("SELECT pg_advisory_xact_lock($1)", [ADVISORY_LOCK_KEY]);
        const gen = fn(q);
        let step = gen.next();
        while (!step.done) {
          const resolved = await step.value;
          step = gen.next(resolved);
        }
        await client.query("COMMIT");
        return step.value;
      } catch (err) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw err;
      } finally {
        client.release();
      }
    },
    async columns(table: string) {
      const res = await pool.query(
        "SELECT column_name FROM information_schema.columns WHERE table_name = $1 ORDER BY ordinal_position",
        [table]
      );
      return res.rows.map((r: { column_name: string }) => r.column_name);
    },
    async close() {
      await pool.end();
    }
  };
}
