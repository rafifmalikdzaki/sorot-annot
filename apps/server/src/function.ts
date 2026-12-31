import { readWelcome } from "./welcome.js";
import { openPostgresDb, postgresOptionsFromEnv } from "./db/postgres.js";
import { runMigrations } from "./db/migrations.js";
import { createS3FileStore } from "./files/s3.js";
import { createNodemailerSender } from "./auth/service.js";
import { createSorotApp } from "./app.js";

export interface FunctionContext {
  waitUntil?: (promise: Promise<unknown>) => void;
}

/**
 * Serverless Request -> Response handler for Vercel, Netlify, and compatible platforms.
 * Requires SOROT_URL, SOROT_SECRET, and a Postgres DATABASE_URL; rejects SQLite with clear error.
 */
export function createFunctionHandler(env: Record<string, string | undefined> = process.env) {
  let cachedApp: Promise<ReturnType<typeof createSorotApp>> | null = null;
  const pending = new Set<Promise<unknown>>();

  return async function handle(req: Request, _ctx?: FunctionContext): Promise<Response> {
    const missing: string[] = [];
    if (!env.SOROT_URL) missing.push("SOROT_URL");
    if (!env.SOROT_SECRET) missing.push("SOROT_SECRET");
    if (!env.DATABASE_URL) missing.push("DATABASE_URL");
    if (!env.S3_ENDPOINT) missing.push("S3_ENDPOINT");
    if (!env.S3_BUCKET) missing.push("S3_BUCKET");

    if (missing.length > 0) {
      return new Response(
        JSON.stringify({
          error: "missing_configuration",
          missing
        }),
        { status: 503, headers: { "content-type": "application/json" } }
      );
    }

    if ((env.SOROT_SECRET ?? "").length < 32) {
      return new Response(
        JSON.stringify({
          error: "secret_too_short",
          message: "SOROT_SECRET must be at least 32 characters."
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

    const boot = async () => {
      const db = openPostgresDb(env.DATABASE_URL!, postgresOptionsFromEnv(env, { max: 1, ssl: true }));
      try {
        await runMigrations(db);
      } catch (err) {
        await db.close();
        throw err;
      }
      const files = createS3FileStore({
        endpoint: env.S3_ENDPOINT!,
        bucket: env.S3_BUCKET!,
        accessKeyId: env.S3_ACCESS_KEY ?? "",
        secretAccessKey: env.S3_SECRET_KEY ?? "",
        ...(env.S3_REGION ? { region: env.S3_REGION } : {})
      });
      await files?.ensureReady?.();
      const mailSender =
        env.SMTP_URL && env.MAIL_FROM
          ? createNodemailerSender(env.SMTP_URL, env.MAIL_FROM)
          : null;

      const corsOrigins = (env.SOROT_CORS_ORIGINS ?? "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);

      return createSorotApp({
        db,
        files,
        ...(corsOrigins.length > 0 ? { corsOrigins } : {}),
        welcome: readWelcome(env.SOROT_WELCOME),
        authConfig: {
          publicUrl: env.SOROT_URL!,
          serverSecret: env.SOROT_SECRET!,
          mailSender,
          adminSecondStep: env.SOROT_ADMIN_2FA !== "off"
        },
        waitUntil: (p) => {
          pending.add(p);
          void p.finally(() => pending.delete(p));
        }
      });
    };

    // Share one boot between concurrent first requests; a failed boot is retried by the next request.
    cachedApp ??= boot().catch((err: unknown) => {
      cachedApp = null;
      throw err;
    });
    const app = await cachedApp;
    const response = await app.fetch(req);
    const pump = (async () => {
      const { openPostgresDb, postgresOptionsFromEnv } = await import("./db/postgres.js");
      const db = openPostgresDb(env.DATABASE_URL!, postgresOptionsFromEnv(env, { max: 1, ssl: true }));
      try {
        const jobs = await db.all<{ id: string }>("SELECT id FROM jobs WHERE status = 'running' LIMIT 4");
        for (const job of jobs) {
          await app.fetch(
            new Request(`https://sorot.internal/api/jobs/${job.id}/step`, {
              method: "POST",
              headers: { "x-sorot-job": env.SOROT_SECRET!, origin: new URL(env.SOROT_URL!).origin }
            })
          );
        }
      } finally {
        await db.close();
      }
    })();
    if (_ctx?.waitUntil) _ctx.waitUntil(pump);
    else pending.add(pump.finally(() => pending.delete(pump)));
    // Keep the invocation alive until background writes finish, even when the host never passed waitUntil.
    if (pending.size > 0) await Promise.allSettled([...pending]);
    return response;
  };
}
