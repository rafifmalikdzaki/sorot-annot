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
  let currentWaitUntil: ((p: Promise<unknown>) => void) | undefined;

  return async function handle(req: Request, ctx?: FunctionContext): Promise<Response> {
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

    currentWaitUntil = ctx?.waitUntil;

    const boot = async () => {
      const db = openPostgresDb(env.DATABASE_URL!, postgresOptionsFromEnv(env, { max: 1, ssl: true }));
      try {
        await runMigrations(db);
      } catch (err) {
        await db.close();
        throw err;
      }
      const files =
        env.S3_ENDPOINT && env.S3_BUCKET
          ? createS3FileStore({
              endpoint: env.S3_ENDPOINT,
              bucket: env.S3_BUCKET,
              accessKeyId: env.S3_ACCESS_KEY ?? "",
              secretAccessKey: env.S3_SECRET_KEY ?? "",
              ...(env.S3_REGION ? { region: env.S3_REGION } : {})
            })
          : undefined;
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
        ...(files ? { files } : {}),
        ...(corsOrigins.length > 0 ? { corsOrigins } : {}),
        welcome: readWelcome(env.SOROT_WELCOME),
        authConfig: {
          publicUrl: env.SOROT_URL!,
          serverSecret: env.SOROT_SECRET!,
          mailSender,
          adminSecondStep: env.SOROT_ADMIN_2FA !== "off"
        },
        waitUntil: (p) => {
          if (currentWaitUntil) currentWaitUntil(p);
        }
      });
    };

    // Share one boot between concurrent first requests; a failed boot is retried by the next request.
    cachedApp ??= boot().catch((err: unknown) => {
      cachedApp = null;
      throw err;
    });
    return (await cachedApp).fetch(req);
  };
}
