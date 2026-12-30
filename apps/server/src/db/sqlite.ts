import { DatabaseSync } from "node:sqlite";
import type { AsyncTxQuery, DbPort, SqlParam } from "./port.js";

/**
 * Thin replaceable wrapper around Node's built-in `node:sqlite`.
 * Enables WAL, synchronous=FULL, foreign_keys=ON, busy_timeout=5000ms, and BEGIN IMMEDIATE transactions.
 */
export function openSqliteDb(filePath: string): DbPort {
  const db = new DatabaseSync(filePath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA synchronous = FULL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA busy_timeout = 5000;");

  const execGet = <T>(sql: string, params: readonly SqlParam[] = []): T | undefined => {
    const stmt = db.prepare(sql);
    const row = stmt.get(...(params as (string | number | bigint | Uint8Array | null)[]));
    return row ? ({ ...(row as Record<string, unknown>) } as T) : undefined;
  };

  const execAll = <T>(sql: string, params: readonly SqlParam[] = []): T[] => {
    const stmt = db.prepare(sql);
    const rows = stmt.all(...(params as (string | number | bigint | Uint8Array | null)[]));
    return rows.map((r) => ({ ...(r as Record<string, unknown>) }) as T);
  };

  const execRun = (sql: string, params: readonly SqlParam[] = []): { changes: number } => {
    const stmt = db.prepare(sql);
    const res = stmt.run(...(params as (string | number | bigint | Uint8Array | null)[]));
    return { changes: Number(res.changes) };
  };

  let txQueue: Promise<void> = Promise.resolve();

  return {
    dialect: "sqlite",
    async get<T>(sql: string, params?: readonly SqlParam[]) {
      return execGet<T>(sql, params);
    },
    async all<T>(sql: string, params?: readonly SqlParam[]) {
      return execAll<T>(sql, params);
    },
    async run(sql: string, params?: readonly SqlParam[]) {
      return execRun(sql, params);
    },
    async exec(sql: string) {
      db.exec(sql);
    },
    tx<T>(fn: (q: AsyncTxQuery) => Generator<Promise<unknown>, T, unknown>): Promise<T> {
      const runSerialized = async (): Promise<T> => {
        const q: AsyncTxQuery = {
          async get<R>(sql: string, params?: readonly SqlParam[]) {
            return execGet<R>(sql, params);
          },
          async all<R>(sql: string, params?: readonly SqlParam[]) {
            return execAll<R>(sql, params);
          },
          async run(sql: string, params?: readonly SqlParam[]) {
            return execRun(sql, params);
          }
        };
        db.exec("BEGIN IMMEDIATE;");
        try {
          const gen = fn(q);
          let step = gen.next();
          while (!step.done) {
            const resolved = await step.value;
            step = gen.next(resolved);
          }
          db.exec("COMMIT;");
          return step.value;
        } catch (err) {
          try {
            db.exec("ROLLBACK;");
          } catch {
            // Ignore rollback errors if transaction already aborted
          }
          throw err;
        }
      };

      const result = txQueue.then(runSerialized, runSerialized);
      txQueue = result.then(
        () => undefined,
        () => undefined
      );
      return result;
    },
    async columns(table: string) {
      const rows = execAll<{ name: string }>(`PRAGMA table_info(${table})`);
      return rows.map((r) => r.name);
    },
    async close() {
      db.close();
    }
  };
}
