import { openPostgresDb } from "./db/postgres.js";
import { runMigrations } from "./db/migrations.js";
import { createSorotApp } from "./app.js";

export interface FunctionContext {
  waitUntil?: (promise: Promise<unknown>) => void;
}

/**
 * Serverless Request -> Response handler for Vercel, Netlify, and compatible platforms.
 * Requires SOROT_URL, SOROT_SECRET, and a Postgres DATABASE_URL; rejects SQLite with clear error.
 */
export function createFunctionHandler(env: Record<string, string | undefined> = process.env) {
  let cachedFetch: ((req: Request) => Promise<Response> | Response) | null = null;

  return async function handle(req: Request, _ctx?: FunctionContext): Promise<Response> {
    const missing: string[] = [];
    if (!env.SOROT_URL) missing.push("SOROT_URL");
    if (!env.SOROT_SECRET) missing.push("SOROT_SECRET");
    if (!env.DATABASE_URL) missing.push("DATABASE_URL");

    if (missing.length > 0) {
      return new Response(
        JSON.stringify({
          error: "missing_configuration",
          missing
        }),
        { status: 503, headers: { "content-type": "application/json" } }
      );
    }

    if (!/^postgres(ql)?:\/\//i.test(env.DATABASE_URL!)) {
      return new Response(
        JSON.stringify({
          error: "sqlite_unsupported_in_function_mode",
          message:
            "SQLite cannot run safely in stateless serverless functions. Provide a Postgres DATABASE_URL."
        }),
        { status: 503, headers: { "content-type": "application/json" } }
      );
    }

    if (!cachedFetch) {
      const db = openPostgresDb(env.DATABASE_URL!);
      await runMigrations(db);
      const app = createSorotApp({
        db,
        authConfig: {
          publicUrl: env.SOROT_URL!,
          serverSecret: env.SOROT_SECRET!
        }
      });
      cachedFetch = (request) => app.fetch(request);
    }

    return cachedFetch(req);
  };
}
