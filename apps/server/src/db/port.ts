export type SqlParam = string | number | bigint | Uint8Array | null;

export interface TxQuery {
  get<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): T | undefined;
  all<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): T[];
  run(sql: string, params?: readonly SqlParam[]): { changes: number };
}

export interface DbPort {
  readonly dialect: "sqlite" | "postgres";
  get<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): Promise<T[]>;
  run(sql: string, params?: readonly SqlParam[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
  /**
   * Generator-based transaction runner.
   * SQLite executes synchronously under BEGIN IMMEDIATE so no request interleaves.
   * Postgres executes inside BEGIN + pg_advisory_xact_lock so writers serialize across replicas.
   */
  tx<T>(fn: (q: AsyncTxQuery) => Generator<Promise<unknown>, T, unknown>): Promise<T>;
  columns(table: string): Promise<string[]>;
  close(): Promise<void>;
}

export interface AsyncTxQuery {
  get<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): Promise<T[]>;
  run(sql: string, params?: readonly SqlParam[]): Promise<{ changes: number }>;
}

/**
 * Converts `?` positional placeholders to Postgres `$1, $2, ...` placeholders outside string literals.
 */
export function toPostgresPlaceholders(sql: string): string {
  let out = "";
  let idx = 0;
  let inSingle = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i]!;
    if (ch === "'") {
      out += ch;
      if (inSingle && sql[i + 1] === "'") {
        out += "'";
        i += 1;
      } else {
        inSingle = !inSingle;
      }
      continue;
    }
    if (ch === "?" && !inSingle) {
      idx += 1;
      out += `$${idx}`;
      continue;
    }
    out += ch;
  }
  return out;
}
