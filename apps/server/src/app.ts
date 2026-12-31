import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { Hono, type Context } from "hono";
import { getConnInfo } from "@hono/node-server/conninfo";
import {
  createId,
  RevisionConflictError,
  SelfReviewError,
  type Actor,
  type AnnotationRevision,
  type Assignment,
  type Decision,
  type Item,
  type Member,
  type PolicyAction,
  type PolicyResource,
  type LabelSetVersion,
  type Project,
  type Role,
  type Thread
} from "@sorot/core";
import { forBrowser, grade, plant } from "@sorot/quality";
import type { Welcome } from "./welcome.js";
import { validateTemplate } from "@sorot/template";
import type { AsyncTxQuery, DbPort, SqlParam } from "./db/port.js";
import type { FileStorePort } from "./files/port.js";
import {
  createAuthService,
  hashToken,
  SESSION_POLICY,
  type AuthConfig,
  type SessionRecord,
  type UserRecord
} from "./auth/service.js";
import { detectAlerts, recordActivity, verifyLogChain, type ActivityRow } from "./audit.js";
import { bodyLimit } from "hono/body-limit";
import { memberNames } from "./members.js";
import { need } from "./policy.js";
import { registerMediaRoutes } from "./media.js";
import { registerProjectSummary } from "./project-summary.js";
import { registerVerifyRoutes } from "./verify/routes.js";
import { registerScaleRoutes } from "./scale.js";
import { refreshItemState } from "./row-state.js";
import { dispatchPendingWebhooks, enqueueWebhookTx, signWebhookBody, validateWebhookUrl, type WebhookEvent } from "./webhooks.js";
import { registerPasskeyRoutes, userHasPasskey } from "./passkeys.js";

export interface SorotAppOptions {
  db: DbPort;
  files?: FileStorePort;
  authConfig: AuthConfig;
  /** Text for the first screen; null or missing keeps the general one. */
  welcome?: Welcome | null;
  hmacKey?: string;
  /** Optional additional allowed browser origins for CORS + CSRF (e.g. SOROT_CORS_ORIGINS). */
  corsOrigins?: string[];
  /** Optional directory containing built apps/web/dist static SPA assets. */
  staticDir?: string;
  /** Optional serverless background task hook (e.g. Vercel/Cloudflare waitUntil). */
  waitUntil?: (promise: Promise<unknown>) => void;
  /** Optional bypass ONLY for contract tests against isolated ephemeral databases. */
  allowUnauthenticatedContract?: boolean;
}

const MIME_BY_EXT: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm"
};

function parseSessionCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === "sorot_session") {
      const v = rest.join("=").trim();
      return v || null;
    }
  }
  return null;
}

/** Prefer the address the host itself wrote, so a caller cannot pick their own rate-limit bucket. */
function clientIp(c: Context): string {
  const trustProxy = Boolean(process.env.VERCEL) || process.env.TRUST_PROXY === "1";
  if (trustProxy) {
    for (const name of ["x-vercel-forwarded-for", "x-real-ip", "x-forwarded-for"]) {
      const value = c.req.header(name)?.split(",")[0]?.trim();
      if (value) return value;
    }
  }
  try {
    const address = getConnInfo(c).remote.address;
    if (address) return address;
  } catch {
    // Tests call the app without a socket.
  }
  return "127.0.0.1";
}

function cookieHeaderFor(
  token: string,
  publicUrl: string,
  options: { clear?: boolean; role?: Role; requestUrl?: string } = {}
): string {
  const secure =
    publicUrl.startsWith("https://") || (options.requestUrl ?? "").startsWith("https://") ? "; Secure" : "";
  if (options.clear) {
    return `sorot_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
  }
  const maxAge = options.role ? `; Max-Age=${SESSION_POLICY[options.role].maxMinutes * 60}` : "";
  return `sorot_session=${token}; HttpOnly; SameSite=Lax; Path=/${maxAge}${secure}`;
}

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

function csrfTokenFor(secret: string, sessionToken: string): string {
  return createHmac("sha256", secret).update(`csrf:${sessionToken}`).digest("hex");
}

function csrfMatches(secret: string, sessionToken: string, given: string): boolean {
  if (!given) return false;
  const expected = csrfTokenFor(secret, sessionToken);
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createSorotApp(opts: SorotAppOptions): Hono {
  const { db } = opts;
  const hmacKey = opts.hmacKey ?? opts.authConfig.serverSecret;
  const auth = createAuthService(db, opts.authConfig);
  const app = new Hono();
  const allowedOrigins = new Set<string>([
    new URL(opts.authConfig.publicUrl).origin,
    ...(opts.corsOrigins ?? []).map((o) => {
      try {
        return new URL(o.trim()).origin;
      } catch {
        return o.trim();
      }
    })
  ]);
  const staticRoot = opts.staticDir ? resolve(opts.staticDir) : null;

  // Say nothing about the cause to the caller; details go to the server log only.
  app.onError((err, c) => {
    if (err instanceof SyntaxError || err instanceof URIError) return c.json({ error: "invalid_request" }, 400);
    console.error(err);
    return c.json({ error: "server_error" }, 500);
  });

  // Strict security headers + CORS preflight + Origin CSRF guard on mutating requests
  app.use("*", async (c, next) => {
    const method = c.req.method.toUpperCase();
    const origin = c.req.header("origin");
    const originAllowed = Boolean(origin && allowedOrigins.has(origin));

    if (originAllowed && origin) {
      c.header("Access-Control-Allow-Origin", origin);
      c.header("Access-Control-Allow-Credentials", "true");
      c.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      c.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-CSRF-Token");
      c.header("Vary", "Origin");
    }

    if (method === "OPTIONS") {
      if (origin && !originAllowed) {
        return c.json({ error: "invalid_origin" }, 403);
      }
      return c.body(null, 204);
    }

    if (method !== "GET" && method !== "HEAD") {
      if (origin && !originAllowed) {
        return c.json({ error: "invalid_origin" }, 403);
      }
      if (c.req.header("sec-fetch-site") === "cross-site") {
        return c.json({ error: "invalid_origin" }, 403);
      }
      const refererOrigin = originOf(c.req.header("referer"));
      const refererAllowed = Boolean(refererOrigin && allowedOrigins.has(refererOrigin));
      const cookie = parseSessionCookie(c.req.header("cookie"));
      const csrfHeader = c.req.header("x-csrf-token") ?? "";
      const csrfOk = cookie ? csrfMatches(hmacKey, cookie, csrfHeader) : false;
      const agentBearer = Boolean(c.req.header("authorization")?.startsWith("Bearer ")) && !cookie;
      const internalJob = c.req.header("x-sorot-job") === hmacKey;
      if (!originAllowed && !refererAllowed && !csrfOk && !agentBearer && !internalJob) {
        return c.json({ error: "invalid_origin" }, 403);
      }
    }

    await next();

    const pathname = new URL(c.req.url).pathname;
    if (pathname.startsWith("/api/")) c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Frame-Options", "DENY");
    c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    c.header(
      "Referrer-Policy",
      pathname.startsWith("/masuk") || pathname.startsWith("/setup-admin")
        ? "no-referrer"
        : "strict-origin-when-cross-origin"
    );
    c.header(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' https://huggingface.co https://datasets-server.huggingface.co https://*.hf.co; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"
    );
    if (opts.authConfig.publicUrl.startsWith("https://")) {
      c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
  });

  async function resolveActorProjectIds(userId: string): Promise<string[]> {
    const rows = await db.all<{ project_id: string | null; data_json: string }>(
      "SELECT project_id, data_json FROM members"
    );
    const ids: string[] = [];
    for (const r of rows) {
      if (!r.project_id) continue;
      try {
        const m = JSON.parse(r.data_json) as { userId?: string; id?: string };
        if (m.userId === userId || m.id === userId) {
          ids.push(r.project_id);
        }
      } catch {
        // Ignore malformed legacy rows
      }
    }
    return ids;
  }

  async function requireAuth(
    c: Context,
    options: { allowPendingTotp?: boolean } = {}
  ): Promise<
    | { ok: true; bypassed: true; session: null; user: null; actor: null }
    | { ok: true; bypassed: false; session: SessionRecord; user: UserRecord; actor: Actor }
    | { ok: false; response: Response }
  > {
    if (opts.allowUnauthenticatedContract) {
      return { ok: true, bypassed: true, session: null, user: null, actor: null };
    }
    if (c.req.header("x-sorot-job") === hmacKey) {
      return { ok: true, bypassed: true, session: null, user: null, actor: null };
    }
    const rawToken = parseSessionCookie(c.req.header("cookie"));
    const verified = await auth.verifySession(rawToken);
    if (!verified) {
      return { ok: false, response: c.json({ error: "unauthenticated" }, 401) };
    }
    if (!options.allowPendingTotp && auth.needsSecondStep(verified.user, verified.session)) {
      return { ok: false, response: c.json({ error: "totp_required" }, 403) };
    }
    if (!options.allowPendingTotp && (verified.session.aal ?? 1) < 2 && (await userHasPasskey(db, verified.user.id))) {
      return { ok: false, response: c.json({ error: "passkey_required" }, 403) };
    }
    const projectIds = await resolveActorProjectIds(verified.user.id);
    const actor: Actor = {
      id: verified.user.id,
      role: verified.user.role,
      projectIds
    };
    return { ok: true, bypassed: false, session: verified.session, user: verified.user, actor };
  }

  async function enforceNeed(
    c: Context,
    action: PolicyAction,
    resource: PolicyResource,
    options: { requireRecentAuth?: boolean } = {}
  ): Promise<
    | { ok: true; actor: Actor | null; session: SessionRecord | null; user: UserRecord | null }
    | { ok: false; response: Response }
  > {
    const authRes = await requireAuth(c);
    if (!authRes.ok) return authRes;
    if (authRes.bypassed) {
      return { ok: true, actor: null, session: null, user: null };
    }
    if (options.requireRecentAuth && !auth.hasRecentAuth(authRes.session, 10)) {
      return { ok: false, response: c.json({ error: "recent_auth_required" }, 403) };
    }
    const ip = clientIp(c);
    const check = await need(db, hmacKey, authRes.actor, action, resource, {
      sessionId: authRes.session.id,
      ip
    });
    if (!check.allowed) {
      return {
        ok: false,
        response: c.json({ error: check.reason ?? "forbidden" }, check.status)
      };
    }
    return { ok: true, actor: authRes.actor, session: authRes.session, user: authRes.user };
  }

  // Small requests only, where anyone can knock or where a single answer is sent.
  const smallBody = bodyLimit({ maxSize: 1024 * 1024, onError: (c) => c.json({ error: "too_large" }, 413) });
  for (const path of ["/api/auth/*", "/api/invitations/*"]) app.use(path, smallBody);
  app.use("/api/verify/*", async (c, next) => {
    if (c.req.path === "/api/verify/import-files") return next();
    return smallBody(c, next);
  });
  app.use("/api/verify/import-files", bodyLimit({ maxSize: 512 * 1024 * 1024, onError: (c) => c.json({ error: "too_large" }, 413) }));
  app.use("/api/projects/:id/sources/upload", bodyLimit({ maxSize: 512 * 1024 * 1024, onError: (c) => c.json({ error: "too_large" }, 413) }));
  app.use("/api/store/items/bulk", bodyLimit({ maxSize: 32 * 1024 * 1024, onError: (c) => c.json({ error: "too_large" }, 413) }));

  app.get("/api/health", async (c) =>
    c.json({
      ok: true,
      dialect: db.dialect,
      welcome: opts.welcome ?? null,
      authProviders: auth.providers(),
      hasAdmin: await auth.hasAnyAdmin(),
      smtpVerified: await auth.isSmtpVerified()
    })
  );

  const accountEvent = (user: UserRecord, action: string, ok: boolean, sessionId: string | null, targetId?: string) =>
    recordActivity(
      db,
      {
        actorId: user.id,
        actorLabel: user.username ?? user.id,
        actorRole: user.role,
        category: "account",
        action,
        ...(targetId ? { targetType: "user", targetId } : {}),
        result: ok ? "ok" : "failed",
        sessionId
      },
      hmacKey
    );

  // ---- Auth routes (strict allowlist; open signup / social closed)
  app.get("/api/auth/me", async (c) => {
    const rawToken = parseSessionCookie(c.req.header("cookie"));
    const verified = await auth.verifySession(rawToken);
    if (!verified) {
      return c.json({ authenticated: false, hasAdmin: await auth.hasAnyAdmin() });
    }
    const projectIds = await resolveActorProjectIds(verified.user.id);
    const names = await memberNames(db);
    return c.json({
      authenticated: true,
      user: {
        id: verified.user.id,
        username: verified.user.username,
        displayName: names.get(verified.user.id) ?? null,
        email: verified.user.email,
        role: verified.user.role,
        totpEnabled: verified.user.totp_enabled === 1
      },
      session: {
        id: verified.session.id,
        aal: verified.session.aal,
        requiresTotp: auth.needsSecondStep(verified.user, verified.session) || ((verified.session.aal ?? 1) < 2 && (await userHasPasskey(db, verified.user.id))),
        maySkipCurrentPassword: auth.maySkipCurrentPassword(verified.session),
        recentAuthValid: auth.hasRecentAuth(verified.session, 10)
      },
      csrfToken: rawToken ? csrfTokenFor(hmacKey, rawToken) : null,
      projectIds
    });
  });

  app.post("/api/auth/setup-admin", async (c) => {
    const body = (await c.req.json()) as {
      token?: string;
      username?: string;
      password?: string;
      deviceLabel?: string;
    };
    const res = await auth.redeemAdminSetupToken({
      token: body.token ?? "",
      username: body.username ?? "",
      password: body.password ?? "",
      deviceLabel: body.deviceLabel ?? "Browser"
    });
    if (!res.ok) {
      return refusedLink(c, res.code, body);
    }
    await recordActivity(
      db,
      {
        actorId: res.user.id,
        actorLabel: res.user.username ?? res.user.id,
        actorRole: "admin",
        category: "account",
        action: "admin.bootstrap",
        result: "ok",
        sessionId: res.sessionId,
        deviceLabel: body.deviceLabel ?? "Browser"
      },
      hmacKey
    );
    c.header("Set-Cookie", cookieHeaderFor(res.sessionToken, opts.authConfig.publicUrl, { role: res.user.role, requestUrl: c.req.url }));
    return c.json({
      ok: true,
      userId: res.user.id,
      role: res.user.role,
      requiresTotp: auth.needsSecondStep(res.user)
    });
  });

  app.post("/api/auth/request-link", async (c) => {
    const body = (await c.req.json()) as { email?: string; deviceLabel?: string };
    const ip = clientIp(c);
    // Answered before the lookup finishes, so neither timing nor mail errors reveal who has an account.
    const sending = auth
      .requestEmailChallenge(body.email ?? "", body.deviceLabel ?? "Browser", ip)
      .catch((err: unknown) => console.error("Sign-in email failed:", err));
    if (opts.waitUntil) opts.waitUntil(sending);
    else await sending;
    const logPromise = recordActivity(
      db,
      {
        actorId: null,
        actorLabel: "email-challenge",
        actorRole: null,
        category: "auth",
        action: "challenge.requested",
        result: "ok",
        ip,
        deviceLabel: body.deviceLabel ?? "Browser"
      },
      hmacKey
    );
    if (opts.waitUntil) opts.waitUntil(logPromise);
    else await logPromise;
    return c.json({ ok: true });
  });

  app.post("/api/auth/request-reset", async (c) => {
    const body = (await c.req.json()) as { email?: string };
    const ip = clientIp(c);
    if (!(await auth.allowTry("resetreq", ip))) return c.json({ error: "too_many_requests" }, 429);
    // Same answer whether or not the email exists. The write must finish before a serverless instance freezes.
    try {
      await auth.requestPasswordReset(String(body.email ?? ""));
    } catch (err) {
      console.error("Password reset request failed:", err);
    }
    return c.json({ ok: true });
  });

  app.post("/api/auth/redeem", async (c) => {
    const body = (await c.req.json()) as {
      token?: string;
      email?: string;
      otp?: string;
      deviceLabel?: string;
    };
    const res = await auth.redeemChallenge({
      ...(body.token ? { token: body.token } : {}),
      ...(body.email ? { email: body.email } : {}),
      ...(body.otp ? { otp: body.otp } : {}),
      deviceLabel: body.deviceLabel ?? "Browser"
    });
    if (!res.ok) {
      await recordActivity(
        db,
        {
          actorId: null,
          actorLabel: "email-redeem",
          actorRole: null,
          category: "auth",
          action: "challenge.failed",
          result: "failed",
          reason: res.code
        },
        hmacKey
      );
      return c.json({ error: res.code }, 401);
    }
    await recordActivity(
      db,
      {
        actorId: res.user.id,
        actorLabel: res.user.username ?? res.user.email ?? res.user.id,
        actorRole: res.user.role,
        category: "auth",
        action: "challenge.redeemed",
        result: "ok",
        sessionId: res.sessionId,
        deviceLabel: body.deviceLabel ?? "Browser"
      },
      hmacKey
    );
    c.header("Set-Cookie", cookieHeaderFor(res.sessionToken, opts.authConfig.publicUrl, { role: res.user.role, requestUrl: c.req.url }));
    return c.json({
      ok: true,
      userId: res.user.id,
      role: res.user.role,
      requiresTotp: auth.needsSecondStep(res.user)
    });
  });

  type SignIn = { username?: string; password?: string; deviceLabel?: string };

  async function passwordSignIn(c: Context, body: SignIn): Promise<Response> {
    const ip = clientIp(c);
    if (!(await auth.allowTry("login", ip, 30))) return c.json({ error: "too_many_requests" }, 429);
    const res = await auth.signInWithPassword(
      body.username ?? "",
      body.password ?? "",
      body.deviceLabel ?? "Browser"
    );
    if (!res.ok) {
      await recordActivity(
        db,
        {
          actorId: null,
          actorLabel: body.username ?? "unknown",
          actorRole: null,
          category: "auth",
          action: "password.failed",
          result: "failed",
          reason: res.code,
          ip
        },
        hmacKey
      );
      return c.json(
        {
          error: "invalidCredentials",
          ...(res.retryAfterMs ? { retryAfterMs: res.retryAfterMs } : {})
        },
        401
      );
    }
    await recordActivity(
      db,
      {
        actorId: res.user.id,
        actorLabel: res.user.username ?? res.user.id,
        actorRole: res.user.role,
        category: "auth",
        action: "password.login",
        result: "ok",
        sessionId: res.sessionId,
        deviceLabel: body.deviceLabel ?? "Browser",
        ip
      },
      hmacKey
    );
    c.header("Set-Cookie", cookieHeaderFor(res.sessionToken, opts.authConfig.publicUrl, { role: res.user.role, requestUrl: c.req.url }));
    return c.json({
      ok: true,
      userId: res.user.id,
      role: res.user.role,
      requiresTotp: res.requiresTotp
    });
  }

  app.post("/api/auth/login", async (c) => passwordSignIn(c, (await c.req.json()) as SignIn));

  /** Opening a link again after joining signs that person in, with the same limits as the sign-in form. */
  async function refusedLink(c: Context, code: string, body: SignIn): Promise<Response> {
    if (code === "already_used") {
      const signedIn = await passwordSignIn(c, body);
      if (signedIn.ok) return signedIn;
    }
    return c.json({ error: code }, 400);
  }

  app.post("/api/auth/logout", async (c) => {
    const rawToken = parseSessionCookie(c.req.header("cookie"));
    const verified = await auth.verifySession(rawToken);
    if (verified) {
      await auth.revokeSession(verified.session.id);
      await recordActivity(
        db,
        {
          actorId: verified.user.id,
          actorLabel: verified.user.username ?? verified.user.id,
          actorRole: verified.user.role,
          category: "auth",
          action: "session.logout",
          result: "ok",
          sessionId: verified.session.id
        },
        hmacKey
      );
    }
    c.header("Set-Cookie", cookieHeaderFor("", opts.authConfig.publicUrl, { clear: true, requestUrl: c.req.url }));
    return c.json({ ok: true });
  });

  app.post("/api/auth/totp/setup", async (c) => {
    const res = await requireAuth(c, { allowPendingTotp: true });
    if (!res.ok) return res.response;
    if (res.bypassed) return c.json({ error: "unauthenticated" }, 401);
    // A password alone must not be enough to replace an authenticator that is already in use.
    if (res.user.totp_enabled === 1 && res.session.aal < 2) return c.json({ error: "totp_required" }, 403);
    const setup = await auth.setupTotp(res.user.id);
    await recordActivity(
      db,
      {
        actorId: res.user.id,
        actorLabel: res.user.username ?? res.user.id,
        actorRole: res.user.role,
        category: "account",
        action: "totp.setup",
        result: "ok",
        sessionId: res.session.id
      },
      hmacKey
    );
    return c.json(setup);
  });

  app.post("/api/auth/totp/verify", async (c) => {
    const res = await requireAuth(c, { allowPendingTotp: true });
    if (!res.ok) return res.response;
    if (res.bypassed) return c.json({ error: "unauthenticated" }, 401);
    const body = (await c.req.json()) as { code?: string };
    if (!(await auth.allowTry("2fa", res.user.id))) return c.json({ error: "too_many_attempts" }, 429);
    const ok = await auth.verifyTotp(res.user.id, res.session.id, body.code ?? "");
    await recordActivity(
      db,
      {
        actorId: res.user.id,
        actorLabel: res.user.username ?? res.user.id,
        actorRole: res.user.role,
        category: "auth",
        action: ok ? "totp.verified" : "totp.failed",
        result: ok ? "ok" : "failed",
        sessionId: res.session.id
      },
      hmacKey
    );
    if (!ok) return c.json({ error: "invalid_totp" }, 401);
    await auth.clearTries("2fa", res.user.id);
    return c.json({ ok: true, aal: 2 });
  });

  app.post("/api/auth/totp/recovery", async (c) => {
    const res = await requireAuth(c, { allowPendingTotp: true });
    if (!res.ok) return res.response;
    if (res.bypassed) return c.json({ error: "unauthenticated" }, 401);
    const body = (await c.req.json()) as { code?: string };
    if (!(await auth.allowTry("2fa", res.user.id))) return c.json({ error: "too_many_attempts" }, 429);
    const ok = await auth.redeemRecoveryCode(res.user.id, res.session.id, body.code ?? "");
    await recordActivity(
      db,
      {
        actorId: res.user.id,
        actorLabel: res.user.username ?? res.user.id,
        actorRole: res.user.role,
        category: "account",
        action: ok ? "recovery_code.used" : "recovery_code.failed",
        result: ok ? "ok" : "failed",
        sessionId: res.session.id
      },
      hmacKey
    );
    if (!ok) return c.json({ error: "invalid_recovery_code" }, 401);
    await auth.clearTries("2fa", res.user.id);
    return c.json({ ok: true, aal: 2 });
  });

  app.post("/api/auth/password", async (c) => {
    const res = await requireAuth(c);
    if (!res.ok) return res.response;
    if (res.bypassed) return c.json({ error: "unauthenticated" }, 401);
    const body = (await c.req.json()) as { current?: string; next?: string };
    const changed = await auth.changePassword(res.user, res.session, String(body.current ?? ""), String(body.next ?? ""));
    await accountEvent(res.user, "password.changed", changed.ok, res.session.id);
    return changed.ok ? c.json({ ok: true }) : c.json({ error: changed.code }, 400);
  });

  app.post("/api/auth/reset-password", async (c) => {
    const body = (await c.req.json()) as { token?: string; password?: string };
    const reset = await auth.redeemPasswordReset(String(body.token ?? ""), String(body.password ?? ""));
    if (!reset.ok) return c.json({ error: reset.code }, 400);
    await accountEvent(reset.user, "password.reset", true, null);
    return c.json({ ok: true });
  });

  /** Admins may reset anyone; organizers only the annotators and reviewers of their own project. */
  const mayReset = (by: { id: string; role: string }, target: { id: string; role: string }) =>
    by.id !== target.id && (by.role === "admin" || ["annotator", "reviewer"].includes(target.role));

  registerMediaRoutes(app, {
    ...(opts.files ? { files: opts.files } : {}),
    guard: (c, action, resource) => enforceNeed(c, action, resource),
    signedIn: async (c) => {
      const authRes = await requireAuth(c);
      if (!authRes.ok) return authRes;
      return { ok: true, actor: authRes.actor };
    }
  });

  registerProjectSummary(app, {
    db,
    signedIn: requireAuth,
    resetRequests: () => auth.resetRequests(),
    mayReset
  });

  async function projectPeople(projectId: string) {
    const members = await db.all<{ data_json: string }>("SELECT data_json FROM members WHERE project_id = ?", [projectId]);
    const ids = new Set(members.map((m) => (JSON.parse(m.data_json) as { userId?: string }).userId));
    const users = await db.all<UserRecord>("SELECT * FROM users WHERE active = 1 ORDER BY created_at");
    return users.filter((u) => ids.has(u.id));
  }

  app.get("/api/projects/:id/people", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "project.manage", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const { user } = guard;
    const names = await memberNames(db);
    const requests = await auth.resetRequests();
    return c.json({
      people: (await projectPeople(projectId)).map((p) => {
        const allowed = user !== null && mayReset(user, p);
        return {
          id: p.id,
          name: names.get(p.id) ?? p.username,
          email: p.username,
          role: p.role,
          mayReset: allowed,
          mayRemove: allowed,
          resetRequest: allowed ? (requests.get(p.id) ?? null) : null
        };
      })
    });
  });

  async function resetTarget(c: Context) {
    const projectId = c.req.param("id") ?? "";
    const guard = await enforceNeed(c, "project.manage", { kind: "project", projectId });
    if (!guard.ok) return guard;
    if (!guard.user) return { ok: false as const, response: c.json({ error: "unauthenticated" }, 401) };
    const target = (await projectPeople(projectId)).find((p) => p.id === c.req.param("uid"));
    if (!target) return { ok: false as const, response: c.json({ error: "not_found" }, 404) };
    if (!mayReset(guard.user, target)) return { ok: false as const, response: c.json({ error: "forbidden" }, 403) };
    return { ok: true as const, user: guard.user, sessionId: guard.session?.id ?? null, target };
  }

  app.post("/api/projects/:id/people/:uid/reset-link", async (c) => {
    const r = await resetTarget(c);
    if (!r.ok) return r.response;
    const link = await auth.createPasswordReset(r.target.id);
    await accountEvent(r.user, "password.reset_link_created", true, r.sessionId, r.target.id);
    return c.json(link);
  });

  app.delete("/api/projects/:id/people/:uid/reset-request", async (c) => {
    const r = await resetTarget(c);
    if (!r.ok) return r.response;
    await auth.dismissResetRequest(r.target.id);
    await accountEvent(r.user, "password.reset_request_dismissed", true, r.sessionId, r.target.id);
    return c.json({ ok: true });
  });

  /** Same rule as a password reset: an organizer may remove reviewers, an admin may remove anyone except themselves. */
  app.delete("/api/projects/:id/people/:uid", async (c) => {
    const r = await resetTarget(c);
    if (!r.ok) return r.response;
    const projectId = c.req.param("id");
    const { target } = r;
    const outcome = await db.tx(function* (q) {
      if (target.role === "admin") {
        const admins = (yield q.get<{ c: number }>("SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND active = 1")) as { c: number };
        if (Number(admins.c) <= 1) return "last_admin" as const;
      }
      const members = (yield q.all("SELECT id, project_id, data_json FROM members WHERE project_id IS NOT NULL")) as Array<{
        id: string;
        project_id: string;
        data_json: string;
      }>;
      const mine = members.filter((m) => (JSON.parse(m.data_json) as { userId?: string }).userId === target.id);
      const here = mine.filter((m) => m.project_id === projectId);
      if (here.length === 0) return "not_found" as const;
      // Detached, not deleted: the row holds the name shown on this person's past checks.
      for (const row of here) yield q.run("UPDATE members SET project_id = NULL WHERE id = ?", [row.id]);
      yield q.run(
        `DELETE FROM assignments WHERE project_id = ? AND annotator_id = ? AND NOT EXISTS (
           SELECT 1 FROM annotation_revisions rev WHERE rev.item_id = assignments.item_id
             AND rev.actor_id = assignments.annotator_id AND rev.submitted = 1
             AND rev.created_at > COALESCE((SELECT MAX(d.created_at) FROM decisions d
               WHERE d.item_id = assignments.item_id AND d.action = 'request_revision'), ''))`,
        [projectId, target.id]
      );
      if (mine.length === here.length) {
        // The suffix frees the email, so the same person can be invited again.
        const off = (name: string | null) => (name === null ? null : `${name}#off#${target.id}`);
        yield q.run("UPDATE users SET active = 0, username = ?, email = ? WHERE id = ?", [off(target.username), off(target.email), target.id]);
        yield q.run("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", [new Date().toISOString(), target.id]);
        yield q.run("DELETE FROM auth_meta WHERE key = ?", [`resetreq:${target.id}`]);
      }
      return "removed" as const;
    });
    if (outcome === "last_admin") return c.json({ error: outcome }, 409);
    if (outcome === "not_found") return c.json({ error: outcome }, 404);
    await accountEvent(r.user, "user.removed", true, r.sessionId, r.target.id);
    return c.json({ ok: true });
  });

  app.post("/api/auth/reauth", async (c) => {
    const res = await requireAuth(c);
    if (!res.ok) return res.response;
    if (res.bypassed) return c.json({ ok: true });
    const body = (await c.req.json()) as { password?: string };
    const ok = await auth.reauthenticateWithPassword(res.user.id, res.session.id, body.password ?? "");
    if (!ok) return c.json({ error: "invalidCredentials" }, 401);
    return c.json({ ok: true });
  });

  app.post("/api/auth/test-email", async (c) => {
    const res = await enforceNeed(c, "user.manage", { kind: "workspace" });
    if (!res.ok) return res.response;
    if (!res.user) return c.json({ ok: false, reason: "smtp_not_configured" }, 400);
    const body = (await c.req.json()) as { to?: string };
    const target = body.to ?? res.user.email ?? "";
    if (!target) return c.json({ error: "email_required" }, 400);
    const sent = await auth.sendTestEmail(target);
    if (!sent.ok) return c.json({ error: sent.reason ?? "smtp_error" }, 400);
    return c.json({ ok: true });
  });

  app.get("/api/auth/sessions", async (c) => {
    const res = await requireAuth(c);
    if (!res.ok) return res.response;
    if (res.bypassed) return c.json({ sessions: [], currentSessionId: null });
    const sessions = await auth.listUserSessions(res.user.id);
    return c.json({ sessions, currentSessionId: res.session.id });
  });

  app.delete("/api/auth/sessions/:id", async (c) => {
    const res = await requireAuth(c);
    if (!res.ok) return res.response;
    if (res.bypassed) return c.json({ ok: true });
    const targetId = c.req.param("id");
    const owned = await auth.listUserSessions(res.user.id);
    if (!owned.some((s) => s.id === targetId)) {
      return c.json({ error: "not_found" }, 404);
    }
    await auth.revokeSession(targetId);
    await recordActivity(
      db,
      {
        actorId: res.user.id,
        actorLabel: res.user.username ?? res.user.id,
        actorRole: res.user.role,
        category: "auth",
        action: "session.revoked",
        targetType: "session",
        targetId,
        result: "ok",
        sessionId: res.session.id
      },
      hmacKey
    );
    return c.json({ ok: true });
  });

  app.post("/api/auth/sessions/revoke-others", async (c) => {
    const res = await requireAuth(c);
    if (!res.ok) return res.response;
    if (res.bypassed) return c.json({ ok: true });
    await auth.revokeOtherSessions(res.user.id, res.session.id);
    await recordActivity(
      db,
      {
        actorId: res.user.id,
        actorLabel: res.user.username ?? res.user.id,
        actorRole: res.user.role,
        category: "auth",
        action: "session.revoked_others",
        result: "ok",
        sessionId: res.session.id
      },
      hmacKey
    );
    return c.json({ ok: true });
  });

  // ---- Invitations (single-use, 7-day, project + role scoped)
  app.post("/api/invitations", async (c) => {
    const body = (await c.req.json()) as {
      projectId?: string;
      email?: string | null;
      role?: Role;
    };
    const projectId = body.projectId ?? "";
    const guard = await enforceNeed(c, "project.manage", { kind: "project", projectId });
    if (!guard.ok) return guard.response;

    const role = body.role ?? "annotator";
    if (!["annotator", "reviewer", "organizer", "admin"].includes(role)) return c.json({ error: "invalid_role" }, 400);
    // Nobody can hand out more power than they have.
    if (role === "admin" && guard.user && guard.user.role !== "admin") return c.json({ error: "admin_only" }, 403);

    try {
      const created = await auth.createInvitation({
        projectId,
        email: body.email ?? null,
        role
      });
      if (guard.user) {
        await recordActivity(
          db,
          {
            actorId: guard.user.id,
            actorLabel: guard.user.username ?? guard.user.id,
            actorRole: guard.user.role,
            category: "account",
            action: "invitation.created",
            projectId,
            result: "ok",
            sessionId: guard.session?.id ?? null
          },
          hmacKey
        );
      }
      return c.json({
        ok: true,
        id: created.id,
        inviteUrl: `${opts.authConfig.publicUrl.replace(/\/$/, "")}/undang#token=${created.token}`,
        token: created.token,
        expiresAt: created.expiresAt
      });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "invitation_failed" }, 400);
    }
  });

  app.get("/api/invitations", async (c) => {
    const projectId = c.req.query("projectId") ?? "";
    const guard = await enforceNeed(c, "project.manage", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    return c.json({ invitations: await auth.listInvitations(projectId) });
  });

  app.delete("/api/invitations/:id", async (c) => {
    const projectId = c.req.query("projectId") ?? "";
    const guard = await enforceNeed(c, "project.manage", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    await auth.revokeInvitation(c.req.param("id"), projectId);
    return c.json({ ok: true });
  });

  app.post("/api/invitations/:id/refresh", async (c) => {
    const projectId = c.req.query("projectId") ?? "";
    const guard = await enforceNeed(c, "project.manage", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const refreshed = await auth.refreshInvitation(c.req.param("id"), projectId);
    if (!refreshed) return c.json({ error: "not_found" }, 404);
    if (guard.user) {
      await recordActivity(
        db,
        {
          actorId: guard.user.id,
          actorLabel: guard.user.username ?? guard.user.id,
          actorRole: guard.user.role,
          category: "account",
          action: "invitation.refreshed",
          projectId,
          result: "ok",
          sessionId: guard.session?.id ?? null
        },
        hmacKey
      );
    }
    return c.json({
      ok: true,
      id: refreshed.id,
      inviteUrl: `${opts.authConfig.publicUrl.replace(/\/$/, "")}/undang#token=${refreshed.token}`,
      expiresAt: refreshed.expiresAt
    });
  });

  app.post("/api/invitations/accept", async (c) => {
    const ip = clientIp(c);
    if (!(await auth.allowTry("invite", ip, 20))) return c.json({ error: "too_many_requests" }, 429);
    const body = (await c.req.json()) as {
      token?: string;
      username?: string;
      password?: string;
      displayName?: string;
      deviceLabel?: string;
    };
    const rawToken = parseSessionCookie(c.req.header("cookie"));
    const signedIn = rawToken ? await auth.verifySession(rawToken) : null;
    const res = await auth.acceptInvitation({
      token: body.token ?? "",
      username: body.username ?? "",
      password: body.password ?? "",
      ...(body.displayName ? { displayName: body.displayName } : {}),
      deviceLabel: body.deviceLabel ?? "Browser",
      ...(signedIn ? { signedInUserId: signedIn.user.id, sessionToken: rawToken ?? "", sessionId: signedIn.session.id } : {})
    });
    if (!res.ok) {
      return refusedLink(c, res.code, body);
    }
    await recordActivity(
      db,
      {
        actorId: res.user.id,
        actorLabel: res.user.username ?? res.user.id,
        actorRole: res.user.role,
        category: "account",
        action: "invitation.accepted",
        projectId: res.projectId,
        result: "ok",
        sessionId: res.sessionId
      },
      hmacKey
    );
    c.header("Set-Cookie", cookieHeaderFor(res.sessionToken, opts.authConfig.publicUrl, { role: res.user.role, requestUrl: c.req.url }));
    return c.json({
      ok: true,
      userId: res.user.id,
      role: res.user.role,
      projectId: res.projectId
    });
  });

  // ---- Webhooks (project-scoped, SSRF-protected)
  app.get("/api/projects/:id/webhooks", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "project.manage", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const rows = await db.all<{
      id: string;
      project_id: string;
      url: string;
      events_json: string;
      enabled: number;
      created_at: string;
    }>("SELECT id, project_id, url, events_json, enabled, created_at FROM webhooks WHERE project_id = ?", [
      projectId
    ]);
    return c.json({
      webhooks: rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        url: r.url,
        events: JSON.parse(r.events_json) as WebhookEvent[],
        enabled: r.enabled === 1,
        createdAt: r.created_at
      }))
    });
  });

  app.post("/api/projects/:id/webhooks", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "project.manage", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const body = (await c.req.json()) as { url?: string; events?: WebhookEvent[] };
    const check = await validateWebhookUrl(body.url ?? "");
    if (!check.ok) {
      return c.json({ error: check.reason }, 400);
    }
    const id = `wh_${randomBytes(10).toString("hex")}`;
    const secret = `whsec_${randomBytes(24).toString("base64url")}`;
    const events = body.events?.length ? body.events : (["item.final", "project.done"] as WebhookEvent[]);
    await db.run(
      `INSERT INTO webhooks (id, project_id, url, secret, events_json, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, 1, ?)`,
      [id, projectId, body.url!, secret, JSON.stringify(events), new Date().toISOString()]
    );
    return c.json({ ok: true, id, secret, events });
  });

  app.delete("/api/projects/:id/webhooks/:wid", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "project.manage", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    await db.run("DELETE FROM webhooks WHERE id = ? AND project_id = ?", [
      c.req.param("wid"),
      projectId
    ]);
    return c.json({ ok: true });
  });

  app.post("/api/projects/:id/webhooks/:wid/test", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "project.manage", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const hook = await db.get<{ url: string; secret: string }>(
      "SELECT url, secret FROM webhooks WHERE id = ? AND project_id = ?",
      [c.req.param("wid"), projectId]
    );
    if (!hook) return c.json({ error: "not_found" }, 404);
    const check = await validateWebhookUrl(hook.url);
    if (!check.ok) return c.json({ error: check.reason }, 400);
    const ts = Math.floor(Date.now() / 1000);
    const bodyJson = JSON.stringify({ event: "project.done", id: `test_${ts}`, project: projectId, count: 0 });
    const signature = signWebhookBody(hook.secret, ts, bodyJson);
    return c.json({ ok: true, signatureHeader: signature, verifiedHost: check.hostname });
  });

  // ---- Admin Agent Token Management (requires admin + recent auth)
  app.get("/api/admin/users", async (c) => {
    const guard = await enforceNeed(c, "user.manage", { kind: "workspace" });
    if (!guard.ok) return guard.response;
    const rows = await db.all<{ id: string; username: string | null; email: string | null; role: string; active: number }>(
      "SELECT id, username, email, role, active FROM users ORDER BY username, id"
    );
    return c.json({ users: rows.map((row) => ({ id: row.id, username: row.username, email: row.email, role: row.role, active: row.active === 1 })) });
  });

  app.get("/api/admin/agent-tokens", async (c) => {
    const guard = await enforceNeed(c, "agent.token_manage", { kind: "workspace" });
    if (!guard.ok) return guard.response;
    const projectId = c.req.query("projectId");
    return c.json({ tokens: await auth.listAgentTokens(projectId) });
  });

  app.post("/api/admin/agent-tokens", async (c) => {
    const guard = await enforceNeed(
      c,
      "agent.token_manage",
      { kind: "workspace" },
      { requireRecentAuth: true }
    );
    if (!guard.ok) return guard.response;
    const body = (await c.req.json()) as {
      projectId?: string;
      name?: string;
      scopes?: string[];
      ttlDays?: number;
    };
    const created = await auth.createAgentToken({
      projectId: body.projectId ?? "",
      name: body.name ?? "agent",
      scopes: body.scopes ?? ["read_items", "suggest"],
      ...(body.ttlDays ? { ttlDays: body.ttlDays } : {})
    });
    if (guard.user) {
      await recordActivity(
        db,
        {
          actorId: guard.user.id,
          actorLabel: guard.user.username ?? guard.user.id,
          actorRole: guard.user.role,
          category: "settings",
          action: "agent_token.created",
          projectId: body.projectId ?? null,
          targetType: "agent_token",
          targetId: created.id,
          result: "ok",
          sessionId: guard.session?.id ?? null
        },
        hmacKey
      );
    }
    return c.json({ ok: true, ...created });
  });

  app.delete("/api/admin/agent-tokens/:id", async (c) => {
    const guard = await enforceNeed(c, "agent.token_manage", { kind: "workspace" });
    if (!guard.ok) return guard.response;
    await auth.revokeAgentToken(c.req.param("id"));
    return c.json({ ok: true });
  });

  // ---- Server-side hidden test questions (strips `test: true` before sending to browser)
  app.post("/api/projects/:projectId/queue", async (c) => {
    const projectId = c.req.param("projectId");
    const guard = await enforceNeed(c, "annotation.read_own", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const body = (await c.req.json()) as {
      user: string;
      itemIds: string[];
      keys: Array<{ id: string; by: string }>;
      every?: number;
      seen?: string[];
    };
    const planted = plant(body.itemIds, body.keys, {
      every: body.every ?? 10,
      user: guard.actor?.id ?? body.user,
      project: projectId,
      seen: body.seen ?? []
    });
    return c.json({ queue: forBrowser(planted) });
  });

  // ---- Agent-scoped API: NEVER returns human labels, submit, approve, delete, or export
  async function verifyAgentBearer(authHeader: string | undefined) {
    if (!authHeader?.startsWith("Bearer ")) return null;
    const raw = authHeader.slice(7).trim();
    const row = await db.get<{
      id: string;
      project_id: string;
      scopes_json: string;
      expires_at: string;
      revoked_at: string | null;
    }>("SELECT * FROM agent_tokens WHERE token_hash = ? AND revoked_at IS NULL", [hashToken(raw)]);
    if (!row || row.expires_at < new Date().toISOString()) return null;
    return { ...row, scopes: JSON.parse(row.scopes_json) as string[] };
  }

  app.get("/api/agent/work-batch", async (c) => {
    const tok = await verifyAgentBearer(c.req.header("authorization"));
    if (!tok || !tok.scopes.includes("read_items")) {
      return c.json({ error: "forbidden" }, 403);
    }
    const items = await db.all<{ data_json: string }>(
      "SELECT data_json FROM items WHERE project_id = ? LIMIT 50",
      [tok.project_id]
    );
    return c.json({
      projectId: tok.project_id,
      items: items.map((r) => {
        const it = JSON.parse(r.data_json) as Item;
        return { id: it.id, hash: it.hash, content: it.content };
      })
    });
  });

  app.get("/api/agent/human-labels", async (c) => {
    const tok = await verifyAgentBearer(c.req.header("authorization"));
    await recordActivity(
      db,
      {
        actorId: tok?.id ?? null,
        actorLabel: tok ? `agent:${tok.id}` : "unknown-agent",
        actorRole: "agent",
        category: "access",
        action: "annotation.read_others",
        projectId: tok?.project_id ?? null,
        result: "denied",
        reason: "agent_cannot_read_human_labels"
      },
      hmacKey
    );
    return c.json({ error: "agent_cannot_read_human_labels" }, 403);
  });

  app.post("/api/agent/suggestions", async (c) => {
    const tok = await verifyAgentBearer(c.req.header("authorization"));
    if (!tok || !tok.scopes.includes("suggest")) {
      return c.json({ error: "forbidden" }, 403);
    }
    const body = (await c.req.json()) as {
      id: string;
      itemId: string;
      itemHash: string;
      guidelineVersion: number;
      suggestions: unknown[];
    };
    const itemRow = await db.get<{ data_json: string }>(
      "SELECT data_json FROM items WHERE id = ? AND project_id = ?",
      [body.itemId, tok.project_id]
    );
    if (!itemRow) return c.json({ error: "not_found" }, 404);
    const item = JSON.parse(itemRow.data_json) as Item;
    if (item.hash !== body.itemHash) {
      return c.json({ error: "stale_item_hash" }, 409);
    }
    await db.run(
      `INSERT INTO agent_suggestions (id, project_id, item_id, agent_token_id, item_hash, guideline_version, data_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        body.id,
        tok.project_id,
        body.itemId,
        tok.id,
        body.itemHash,
        body.guidelineVersion,
        JSON.stringify(body.suggestions),
        new Date().toISOString()
      ]
    );
    return c.json({ ok: true });
  });

  // ---- Activity audit routes (read-only; scoped by role)
  app.get("/api/activity", async (c) => {
    const authRes = await requireAuth(c);
    if (!authRes.ok) return authRes.response;

    let rows: ActivityRow[];
    if (authRes.bypassed || authRes.user.role === "admin") {
      rows = await db.all<ActivityRow>("SELECT * FROM activity_events ORDER BY at DESC LIMIT 100");
    } else if (authRes.user.role === "organizer") {
      const pids = authRes.actor.projectIds;
      const allRows = await db.all<ActivityRow>(
        "SELECT * FROM activity_events ORDER BY at DESC LIMIT 200"
      );
      rows = allRows.filter(
        (r) => r.actor_id === authRes.user.id || (r.project_id !== null && pids.includes(r.project_id))
      );
    } else {
      rows = await db.all<ActivityRow>(
        "SELECT * FROM activity_events WHERE actor_id = ? ORDER BY at DESC LIMIT 100",
        [authRes.user.id]
      );
    }
    return c.json({ events: rows, alerts: detectAlerts(rows) });
  });

  app.get("/api/activity/verify", async (c) => {
    const guard = await enforceNeed(c, "user.manage", { kind: "workspace" });
    if (!guard.ok) return guard.response;
    return c.json(await verifyLogChain(db));
  });

  // ---- Media / File proxy supporting HTTP Range
  app.get("/api/files/:key", async (c) => {
    const authRes = await requireAuth(c);
    if (!authRes.ok) return authRes.response;
    if (!opts.files) return c.json({ error: "files_not_configured" }, 503);
    const key = decodeURIComponent(c.req.param("key"));
    const rangeHdr = c.req.header("range");
    let range: { start: number; end?: number } | undefined;
    if (rangeHdr) {
      const m = /bytes=(\d+)-(\d*)/.exec(rangeHdr);
      if (m) {
        range = {
          start: Number(m[1]),
          ...(m[2] ? { end: Number(m[2]) } : {})
        };
      }
    }
    // Project files are only served by the project route, which checks membership.
    if (key.startsWith("p_") || key.startsWith("d_") || key.split(/[\\/]/).includes("..") || key.includes("\0")) return c.json({ error: "not_found" }, 404);
    const found = await opts.files.get(key, range);
    if (!found) return c.json({ error: "not_found" }, 404);
    const buf = found.data.buffer.slice(
      found.data.byteOffset,
      found.data.byteOffset + found.data.byteLength
    ) as ArrayBuffer;
    if (range) {
      const endByte = range.start + found.data.byteLength - 1;
      return new Response(buf, {
        status: 206,
        headers: {
          "content-type": found.contentType,
          "content-range": `bytes ${range.start}-${endByte}/${found.totalSize}`,
          "accept-ranges": "bytes"
        }
      });
    }
    return new Response(buf, {
      status: 200,
      headers: {
        "content-type": found.contentType,
        "accept-ranges": "bytes"
      }
    });
  });

  // ---- StorePort REST endpoints (used by @sorot/store-server; guarded by session + need())

  class WrongProjectError extends Error {}

  type ProjectRow = { id: string; projectId: string | null };

  /** Upsert that refuses to move or overwrite a row belonging to another project. */
  function* upsertInProject(q: AsyncTxQuery, table: string, row: ProjectRow, extra: Record<string, SqlParam> = {}) {
    const cols = { id: row.id, project_id: row.projectId, ...extra, data_json: JSON.stringify(row) };
    const names = Object.keys(cols);
    const updates = names.filter((n) => n !== "id" && n !== "project_id").map((n) => `${n} = excluded.${n}`);
    const res = (yield q.run(
      `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})
       ON CONFLICT(id) DO UPDATE SET ${updates.join(", ")}
       WHERE COALESCE(${table}.project_id, '') = COALESCE(excluded.project_id, '')`,
      Object.values(cols)
    )) as { changes: number };
    if (res.changes !== 1) throw new WrongProjectError();
  }

  async function saveInProject(
    c: Context,
    table: string,
    rows: ProjectRow[],
    extra?: Record<string, SqlParam>,
    extraFor?: (row: ProjectRow) => Record<string, SqlParam>
  ) {
    try {
      await db.tx(function* (q) {
        for (const row of rows) yield* upsertInProject(q, table, row, extraFor ? extraFor(row) : extra);
      });
      return c.json({ ok: true });
    } catch (err) {
      if (err instanceof WrongProjectError) return c.json({ error: "belongs_to_other_project" }, 409);
      throw err;
    }
  }

  async function itemInProject(itemId: string, projectId: string): Promise<boolean> {
    return Boolean(await db.get("SELECT id FROM items WHERE id = ? AND project_id = ?", [itemId, projectId]));
  }

  async function isVerification(projectId: string): Promise<boolean> {
    const row = await db.get<{ data_json: string }>("SELECT data_json FROM projects WHERE id = ?", [projectId]);
    return row !== undefined && (JSON.parse(row.data_json) as Project).workflow === "pii_verify";
  }

  /**
   * Which items' answers from other people this person may see.
   * Annotators must submit first; anyone assigned an item must submit it first.
   */
  async function othersVisible(actor: Actor | null, projectId: string): Promise<(itemId: string) => boolean> {
    if (!actor) return () => true;
    const submitted = new Set(
      (
        await db.all<{ item_id: string }>(
          "SELECT DISTINCT item_id FROM annotation_revisions WHERE project_id = ? AND actor_id = ? AND submitted = 1",
          [projectId, actor.id]
        )
      ).map((r) => r.item_id)
    );
    // Any verification row may be handed to a reviewer later, so only rows they already answered are open to them.
    const verifying = (await isVerification(projectId)) && actor.role !== "admin" && actor.role !== "organizer";
    if (actor.role === "annotator" || verifying) return (id) => submitted.has(id);
    const assigned = new Set(
      (
        await db.all<{ item_id: string }>(
          "SELECT item_id FROM assignments WHERE project_id = ? AND annotator_id = ?",
          [projectId, actor.id]
        )
      ).map((r) => r.item_id)
    );
    return (id) => submitted.has(id) || !assigned.has(id);
  }
  app.put("/api/store/workspaces/:id", async (c) => {
    const guard = await enforceNeed(c, "project.create", { kind: "workspace" });
    if (!guard.ok) return guard.response;
    const body = (await c.req.json()) as { id: string; name: string; createdAt: string };
    await db.run(
      "INSERT INTO workspaces (id, name, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name",
      [body.id, body.name, body.createdAt]
    );
    return c.json({ ok: true });
  });

  app.get("/api/store/workspaces", async (c) => {
    const authRes = await requireAuth(c);
    if (!authRes.ok) return authRes.response;
    const rows = await db.all<{ id: string; name: string; created_at: string }>(
      "SELECT * FROM workspaces"
    );
    return c.json(rows.map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at })));
  });

  app.get("/api/store/workspaces/:id", async (c) => {
    const authRes = await requireAuth(c);
    if (!authRes.ok) return authRes.response;
    const r = await db.get<{ id: string; name: string; created_at: string }>(
      "SELECT * FROM workspaces WHERE id = ?",
      [c.req.param("id")]
    );
    return c.json(r ? { id: r.id, name: r.name, createdAt: r.created_at } : null);
  });

  app.put("/api/store/projects/:id", async (c) => {
    const body = (await c.req.json()) as Project;
    const projectId = c.req.param("id");
    if (body.id !== projectId) return c.json({ error: "id_mismatch" }, 400);
    const existing = await db.get<{ workspace_id: string }>("SELECT workspace_id FROM projects WHERE id = ?", [
      projectId
    ]);
    const guard = existing
      ? await enforceNeed(c, "project.manage", { kind: "project", projectId })
      : await enforceNeed(c, "project.create", { kind: "workspace" });
    if (!guard.ok) return guard.response;
    if (body.template !== undefined) {
      const checked = validateTemplate(body.template);
      if (!checked.ok) return c.json({ error: "invalid_template", details: checked.errors }, 400);
      body.template = checked.value;
    }
    await db.tx(function* (q) {
      const created = (yield q.run(
        "INSERT INTO projects (id, workspace_id, data_json, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
        [projectId, body.workspaceId, JSON.stringify(body), body.createdAt]
      )) as { changes: number };
      if (created.changes === 0) {
        const row = (yield q.get<{ data_json: string }>("SELECT data_json FROM projects WHERE id = ?", [projectId])) as { data_json: string };
        const now = JSON.parse(row.data_json) as Project;
        // Verification settings have their own routes. An older page must not put back what it loaded earlier.
        const next: Project =
          now.workflow === "pii_verify"
            ? {
                ...body,
                workflow: now.workflow,
                annotatorsPerItem: now.annotatorsPerItem,
                activeLabelSetVersion: Math.max(now.activeLabelSetVersion, body.activeLabelSetVersion),
                activeGuidelineVersion: Math.max(now.activeGuidelineVersion, body.activeGuidelineVersion),
                ...(now.formulas ? { formulas: now.formulas } : {})
              }
            : body;
        yield q.run("UPDATE projects SET data_json = ? WHERE id = ?", [JSON.stringify(next), projectId]);
      } else if (guard.user) {
        // Without this row an organizer would be locked out of the project they just made.
        yield* upsertInProject(q, "members", {
          id: createId(),
          projectId,
          workspaceId: body.workspaceId,
          userId: guard.user.id,
          displayName: guard.user.username ?? guard.user.id,
          email: guard.user.email,
          role: guard.user.role,
          active: true,
          createdAt: new Date().toISOString()
        } as ProjectRow);
      }
    });
    return c.json({ ok: true });
  });

  app.get("/api/store/projects", async (c) => {
    const authRes = await requireAuth(c);
    if (!authRes.ok) return authRes.response;
    const wsId = c.req.query("workspaceId");
    const rows = wsId
      ? await db.all<{ data_json: string }>("SELECT data_json FROM projects WHERE workspace_id = ?", [wsId])
      : await db.all<{ data_json: string }>("SELECT data_json FROM projects");
    const all = rows.map((r) => JSON.parse(r.data_json) as Project);
    if (authRes.bypassed || authRes.user.role === "admin") {
      return c.json(all);
    }
    return c.json(all.filter((p) => authRes.actor.projectIds.includes(p.id)));
  });

  app.get("/api/store/projects/:id", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "annotation.read_own", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const r = await db.get<{ data_json: string }>("SELECT data_json FROM projects WHERE id = ?", [
      projectId
    ]);
    return c.json(r ? JSON.parse(r.data_json) : null);
  });

  app.put("/api/store/members/:id", async (c) => {
    const body = (await c.req.json()) as Member;
    const guard = body.projectId
      ? await enforceNeed(c, "project.manage", { kind: "project", projectId: body.projectId })
      : await enforceNeed(c, "user.manage", { kind: "workspace" });
    if (!guard.ok) return guard.response;
    return saveInProject(c, "members", [body]);
  });

  app.get("/api/store/projects/:id/members", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "annotation.read_own", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const rows = await db.all<{ data_json: string }>("SELECT data_json FROM members WHERE project_id = ?", [
      projectId
    ]);
    const members = rows.map((r) => {
      const m = JSON.parse(r.data_json) as { email?: string | null; name?: string; displayName?: string; userId?: string };
      return { ...m, displayName: m.displayName ?? m.name ?? m.userId ?? "" };
    });
    const manager = !guard.actor || guard.actor.role === "admin" || guard.actor.role === "organizer";
    return c.json(manager ? members : members.map((m) => ({ ...m, email: null })));
  });

  app.put("/api/store/label-sets/:id", async (c) => {
    const body = (await c.req.json()) as { id: string; projectId: string; version: number };
    const guard = await enforceNeed(c, "label.manage_project", {
      kind: "project",
      projectId: body.projectId
    });
    if (!guard.ok) return guard.response;
    if (await isVerification(body.projectId)) {
      // Reviewers add labels and organizers add tags meanwhile, so build on the newest version whatever the page had.
      await db.tx(function* (q) {
        const same = (yield q.get("SELECT id FROM label_set_versions WHERE id = ?", [body.id])) as unknown;
        if (same) return;
        const row = (yield q.get<{ data_json: string }>(
          "SELECT data_json FROM label_set_versions WHERE project_id = ? ORDER BY version DESC LIMIT 1",
          [body.projectId]
        )) as { data_json: string };
        const now = JSON.parse(row.data_json) as LabelSetVersion;
        const wanted = (body as unknown as LabelSetVersion).labels;
        const labels = [...wanted, ...now.labels.filter((l) => !wanted.some((x) => x.id === l.id))];
        const next = { ...body, version: now.version + 1, labels, sampleFields: now.sampleFields ?? [] };
        yield q.run("INSERT INTO label_set_versions (id, project_id, version, data_json) VALUES (?, ?, ?, ?)", [body.id, body.projectId, next.version, JSON.stringify(next)]);
      });
      return c.json({ ok: true });
    }
    return saveInProject(c, "label_set_versions", [body], { version: body.version });
  });

  app.get("/api/store/projects/:id/label-sets", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "annotation.read_own", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const rows = await db.all<{ data_json: string }>(
      "SELECT data_json FROM label_set_versions WHERE project_id = ? ORDER BY version ASC",
      [projectId]
    );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.put("/api/store/guidelines/:id", async (c) => {
    const body = (await c.req.json()) as { id: string; projectId: string; version: number };
    const guard = await enforceNeed(c, "guideline.manage", {
      kind: "project",
      projectId: body.projectId
    });
    if (!guard.ok) return guard.response;
    if (await isVerification(body.projectId)) {
      const last = await db.get<{ v: number | null }>("SELECT MAX(version) AS v FROM guideline_versions WHERE project_id = ?", [body.projectId]);
      if (body.version !== Number(last?.v ?? 0) + 1) return c.json({ error: "changed_elsewhere" }, 409);
    }
    return saveInProject(c, "guideline_versions", [body], { version: body.version });
  });

  app.get("/api/store/projects/:id/guidelines", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "annotation.read_own", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const rows = await db.all<{ data_json: string }>(
      "SELECT data_json FROM guideline_versions WHERE project_id = ? ORDER BY version ASC",
      [projectId]
    );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.post("/api/store/items/bulk", async (c) => {
    const authed = await requireAuth(c);
    if (!authed.ok) return authed.response;
    const rows = (await c.req.json()) as ProjectRow[];
    if (!Array.isArray(rows)) return c.json({ error: "invalid_request" }, 400);
    for (const projectId of new Set(rows.map((r) => r.projectId ?? ""))) {
      const guard = await enforceNeed(c, "item.upload", { kind: "project", projectId });
      if (!guard.ok) return guard.response;
    }
    try {
      await db.tx(function* (q) {
        for (let start = 0; start < rows.length; start += 200) {
          const batch = rows.slice(start, start + 200);
          for (const row of batch) {
            const item = row as ProjectRow & { externalId?: string | null; content?: { text?: unknown } };
            const text = typeof item.content?.text === "string" ? item.content.text : "";
            yield* upsertInProject(q, "items", row, {
              search_text: `${item.externalId ?? ""} ${text}`.toLowerCase(),
              row_state: "open"
            });
          }
        }
      });
    } catch (err) {
      if (err instanceof WrongProjectError) return c.json({ error: "belongs_to_other_project" }, 409);
      throw err;
    }
    for (const projectId of new Set(rows.map((r) => r.projectId ?? ""))) {
      const missing = await db.all<{ id: string }>(
        "SELECT id FROM items WHERE project_id = ? AND position IS NULL ORDER BY id",
        [projectId]
      );
      const startAt = Number((await db.get<{ n: number }>("SELECT COALESCE(MAX(position), -1) AS n FROM items WHERE project_id = ?", [projectId]))?.n ?? -1);
      for (let i = 0; i < missing.length; i += 200) {
        const batch = missing.slice(i, i + 200);
        for (const [j, row] of batch.entries()) {
          await db.run("UPDATE items SET position = ? WHERE id = ?", [startAt + 1 + i + j, row.id]);
        }
      }
    }
    return c.json({ ok: true });
  });

  app.get("/api/store/items/:id/suggestions", async (c) => {
    const authRes = await requireAuth(c);
    if (!authRes.ok) return authRes.response;
    const item = await db.get<{ project_id: string }>("SELECT project_id FROM items WHERE id = ?", [c.req.param("id")]);
    if (!item) return c.json({ suggestions: [] });
    const guard = await enforceNeed(c, "annotation.read_own", { kind: "project", projectId: item.project_id });
    if (!guard.ok) return guard.response;
    const rows = await db.all<{ data_json: string }>("SELECT data_json FROM agent_suggestions WHERE item_id = ?", [c.req.param("id")]);
    return c.json({ suggestions: rows.map((row) => JSON.parse(row.data_json)) });
  });

  app.get("/api/store/items/:id", async (c) => {
    const authRes = await requireAuth(c);
    if (!authRes.ok) return authRes.response;
    const r = await db.get<{ project_id: string; data_json: string }>(
      "SELECT project_id, data_json FROM items WHERE id = ?",
      [c.req.param("id")]
    );
    if (!r) return c.json(null);
    if (!authRes.bypassed && authRes.user.role !== "admin" && !authRes.actor.projectIds.includes(r.project_id)) {
      return c.json({ error: "not_found" }, 404);
    }
    if (
      !authRes.bypassed &&
      authRes.user.role !== "admin" &&
      authRes.user.role !== "organizer"
    ) {
      const assigned = await db.get<{ id: string }>(
        "SELECT id FROM assignments WHERE item_id = ? AND annotator_id = ?",
        [c.req.param("id"), authRes.user.id]
      );
      const verifying = await isVerification(r.project_id);
      const submitted = verifying
        ? null
        : await db.get<{ id: string }>(
            "SELECT id FROM annotation_revisions WHERE item_id = ? AND submitted = 1 LIMIT 1",
            [c.req.param("id")]
          );
      if (authRes.user.role === "annotator" && !assigned) return c.json({ error: "not_found" }, 404);
      if (authRes.user.role === "reviewer" && !assigned && !submitted) return c.json({ error: "not_found" }, 404);
    }
    return c.json(JSON.parse(r.data_json));
  });

  app.get("/api/store/projects/:id/items", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "annotation.read_own", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const manager = !guard.actor || guard.actor.role === "admin" || guard.actor.role === "organizer";
    const verifying = await isVerification(projectId);
    const rows = manager
      ? await db.all<{ data_json: string }>("SELECT data_json FROM items WHERE project_id = ?", [projectId])
      : guard.actor?.role === "reviewer" && !verifying
        ? await db.all<{ data_json: string }>(
            `SELECT i.data_json FROM items i
             WHERE i.project_id = ?
               AND (
                 EXISTS (SELECT 1 FROM assignments a WHERE a.item_id = i.id AND a.annotator_id = ?)
                 OR EXISTS (SELECT 1 FROM annotation_revisions r WHERE r.item_id = i.id AND r.submitted = 1)
               )`,
            [projectId, guard.actor.id]
          )
        : await db.all<{ data_json: string }>(
            `SELECT i.data_json FROM items i
             JOIN assignments a ON a.item_id = i.id AND a.annotator_id = ?
             WHERE i.project_id = ?`,
            [guard.actor!.id, projectId]
          );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.put("/api/store/assignments/:id", async (c) => {
    const body = (await c.req.json()) as Assignment;
    const guard = await enforceNeed(c, "item.assign", { kind: "project", projectId: body.projectId });
    if (!guard.ok) return guard.response;
    return saveInProject(c, "assignments", [body], { item_id: body.itemId, annotator_id: body.annotatorId });
  });

  app.get("/api/store/projects/:id/assignments", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "annotation.read_own", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const manager = !guard.actor || guard.actor.role === "admin" || guard.actor.role === "organizer";
    const rows = manager
      ? await db.all<{ data_json: string }>("SELECT data_json FROM assignments WHERE project_id = ?", [projectId])
      : await db.all<{ data_json: string }>(
          "SELECT data_json FROM assignments WHERE project_id = ? AND annotator_id = ?",
          [projectId, guard.actor!.id]
        );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.post("/api/store/revisions", async (c) => {
    const rev = (await c.req.json()) as AnnotationRevision;
    const guard = await enforceNeed(c, "annotation.submit", {
      kind: "item",
      projectId: rev.projectId
    });
    if (!guard.ok) return guard.response;
    if (guard.actor) {
      rev.actorId = guard.actor.id;
      if (!(await itemInProject(rev.itemId, rev.projectId))) return c.json({ error: "not_found" }, 404);
      const row = await db.get<{ data_json: string }>("SELECT data_json FROM projects WHERE id = ?", [rev.projectId]);
      if (row && (JSON.parse(row.data_json) as Project).workflow === "pii_verify") {
        return c.json({ error: "use_verify_api" }, 409);
      }
      if (guard.actor.role === "annotator") {
        const assigned = await db.get<{ id: string }>(
          "SELECT id FROM assignments WHERE item_id = ? AND annotator_id = ?",
          [rev.itemId, guard.actor.id]
        );
        if (!assigned) return c.json({ error: "not_found" }, 404);
      }
    }
    try {
      await db.tx(function* (q) {
        const sameId = (yield q.get<{ id: string }>(
          "SELECT id FROM annotation_revisions WHERE id = ?",
          [rev.id]
        )) as { id: string } | undefined;
        if (sameId) return;

        const latest = (yield q.get<{ data_json: string }>(
          "SELECT data_json FROM annotation_revisions WHERE project_id = ? AND item_id = ? AND actor_id = ? ORDER BY created_at DESC, id DESC LIMIT 1",
          [rev.projectId, rev.itemId, rev.actorId]
        )) as { data_json: string } | undefined;

        if (latest) {
          const latestRev = JSON.parse(latest.data_json) as AnnotationRevision;
          if (rev.parentId !== latestRev.id) {
            throw new RevisionConflictError(rev.itemId, rev.parentId, latestRev);
          }
        }

        yield q.run(
          "INSERT INTO annotation_revisions (id, project_id, item_id, actor_id, parent_id, created_at, submitted, data_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
          [
            rev.id,
            rev.projectId,
            rev.itemId,
            rev.actorId,
            rev.parentId,
            rev.createdAt,
            rev.submittedAt ? 1 : 0,
            JSON.stringify(rev)
          ]
        );
      });
      await refreshItemState(db, rev.projectId, rev.itemId);
      if (rev.submittedAt) {
        const gold = await db.get<{ data_json: string }>("SELECT data_json FROM gold_keys WHERE project_id = ? AND item_id = ?", [rev.projectId, rev.itemId]);
        if (gold) {
          try {
            const key = JSON.parse(gold.data_json) as { answer?: unknown };
            const payload = Array.isArray(rev.payload) ? rev.payload : [];
            const first = payload[0] as { type?: string; label?: string } | undefined;
            const type = first?.type === "span" ? "highlight" : first?.type === "bbox" ? "box" : "choice";
            const given = type === "choice" ? (first?.label ?? payload) : payload;
            const result = grade({ type, answer: key.answer ?? given }, given);
            await db.run(
              `INSERT INTO gold_results (project_id, item_id, actor_id, score, ok, created_at) VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT (project_id, item_id, actor_id) DO UPDATE SET score = excluded.score, ok = excluded.ok, created_at = excluded.created_at`,
              [rev.projectId, rev.itemId, rev.actorId, result.score, result.ok ? 1 : 0, new Date().toISOString()]
            );
          } catch {
            // Ungradable gold answers stay unscored rather than blocking submit.
          }
        }
        await db.tx(function* (q) {
          yield* enqueueWebhookTx(q, rev.projectId, "item.final", { item_id: rev.itemId });
        });
      }
      if (guard.user) {
        await recordActivity(
          db,
          {
            actorId: guard.user.id,
            actorLabel: guard.user.username ?? guard.user.id,
            actorRole: guard.user.role,
            category: "annotation",
            action: rev.submittedAt ? "revision.submitted" : "revision.saved",
            projectId: rev.projectId,
            targetType: "item",
            targetId: rev.itemId,
            result: "ok",
            sessionId: guard.session?.id ?? null
          },
          hmacKey
        );
      }
      return c.json({ ok: true });
    } catch (err) {
      if (err instanceof RevisionConflictError) {
        return c.json(
          {
            error: "revision_conflict",
            latestRevision: err.latestRevision
          },
          409
        );
      }
      throw err;
    }
  });

  app.get("/api/store/projects/:id/revisions", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "annotation.read_own", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const itemId = c.req.query("itemId");
    const rows = itemId
      ? await db.all<{ data_json: string }>(
          "SELECT data_json FROM annotation_revisions WHERE project_id = ? AND item_id = ? ORDER BY created_at ASC",
          [projectId, itemId]
        )
      : await db.all<{ data_json: string }>(
          "SELECT data_json FROM annotation_revisions WHERE project_id = ? AND created_at >= ? ORDER BY created_at ASC",
          [projectId, c.req.query("since") ?? ""]
        );
    const all = rows.map((r) => JSON.parse(r.data_json) as AnnotationRevision);
    // Server-enforced blind mode: annotators only ever receive their own revisions
    if (guard.actor && guard.actor.role === "annotator") {
      return c.json(all.filter((r) => r.actorId === guard.actor!.id));
    }
    const visible = await othersVisible(guard.actor, projectId);
    return c.json(all.filter((r) => r.actorId === guard.actor?.id || visible(r.itemId)));
  });

  app.get("/api/store/projects/:id/revisions/visible", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "annotation.read_own", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const itemId = c.req.query("itemId") ?? "";
    const actorId = guard.actor ? guard.actor.id : (c.req.query("actorId") ?? "");
    const role = guard.actor ? guard.actor.role : (c.req.query("role") ?? "annotator");
    const projRow = await db.get<{ data_json: string }>("SELECT data_json FROM projects WHERE id = ?", [
      projectId
    ]);
    const proj = projRow ? (JSON.parse(projRow.data_json) as Project) : null;
    const rows = await db.all<{ data_json: string }>(
      "SELECT data_json FROM annotation_revisions WHERE project_id = ? AND item_id = ? ORDER BY created_at ASC",
      [projectId, itemId]
    );
    const all = rows.map((r) => JSON.parse(r.data_json) as AnnotationRevision);
    if (role === "annotator") {
      if (proj?.blindMode !== false) {
        return c.json(all.filter((r) => r.actorId === actorId));
      }
      const submitted = all.some((r) => r.actorId === actorId && r.submittedAt !== null);
      return c.json(submitted ? all : all.filter((r) => r.actorId === actorId));
    }
    const visible = await othersVisible(guard.actor, projectId);
    return c.json(all.filter((r) => r.actorId === actorId || visible(r.itemId)));
  });

  app.post("/api/store/decisions", async (c) => {
    const dec = (await c.req.json()) as Decision;
    const guard = await enforceNeed(c, "decision.create", {
      kind: "item",
      projectId: dec.projectId
    });
    if (!guard.ok) return guard.response;
    if (guard.actor) {
      dec.reviewerId = guard.actor.id;
      if (!(await itemInProject(dec.itemId, dec.projectId))) return c.json({ error: "not_found" }, 404);
      const row = await db.get<{ data_json: string }>("SELECT data_json FROM projects WHERE id = ?", [dec.projectId]);
      if (row && (JSON.parse(row.data_json) as Project).workflow === "pii_verify") {
        return c.json({ error: "use_verify_api" }, 409);
      }
    }
    try {
      await db.tx(function* (q) {
        const same = (yield q.get<{ id: string }>("SELECT id FROM decisions WHERE id = ?", [dec.id])) as
          | { id: string }
          | undefined;
        if (same) return;
        const ownRev = (yield q.get<{ id: string }>(
          "SELECT id FROM annotation_revisions WHERE project_id = ? AND item_id = ? AND actor_id = ? LIMIT 1",
          [dec.projectId, dec.itemId, dec.reviewerId]
        )) as { id: string } | undefined;
        if (ownRev) {
          throw new SelfReviewError(dec.itemId, dec.reviewerId);
        }
        yield q.run(
          "INSERT INTO decisions (id, project_id, item_id, reviewer_id, created_at, action, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [dec.id, dec.projectId, dec.itemId, dec.reviewerId, dec.createdAt, dec.action, JSON.stringify(dec)]
        );
      });
      await refreshItemState(db, dec.projectId, dec.itemId);
      await db.tx(function* (q) {
        yield* enqueueWebhookTx(q, dec.projectId, dec.action === "request_revision" ? "item.returned" : "item.final", { item_id: dec.itemId });
      });
      return c.json({ ok: true });
    } catch (err) {
      if (err instanceof SelfReviewError) {
        return c.json({ error: "self_review" }, 403);
      }
      throw err;
    }
  });

  app.get("/api/store/projects/:id/decisions", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "annotation.read_own", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const itemId = c.req.query("itemId");
    const rows = itemId
      ? await db.all<{ data_json: string }>(
          "SELECT data_json FROM decisions WHERE project_id = ? AND item_id = ? ORDER BY created_at ASC",
          [projectId, itemId]
        )
      : await db.all<{ data_json: string }>(
          "SELECT data_json FROM decisions WHERE project_id = ? AND created_at >= ? ORDER BY created_at ASC",
          [projectId, c.req.query("since") ?? ""]
        );
    const visible = await othersVisible(guard.actor, projectId);
    const all = rows.map((r) => JSON.parse(r.data_json) as { itemId: string });
    return c.json(all.filter((r) => visible(r.itemId)));
  });

  app.post("/api/store/sample-field-revisions", async (c) => {
    const body = (await c.req.json()) as {
      id: string;
      projectId: string;
      itemId: string;
      actorId: string;
      createdAt: string;
    };
    const guard = await enforceNeed(c, "tag.manage", { kind: "project", projectId: body.projectId });
    if (!guard.ok) return guard.response;
    if (await isVerification(body.projectId)) return c.json({ error: "use_verify_api" }, 409);
    if (guard.actor) body.actorId = guard.actor.id;
    await db.run(
      "INSERT INTO sample_field_revisions (id, project_id, item_id, created_at, data_json) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
      [body.id, body.projectId, body.itemId, body.createdAt, JSON.stringify(body)]
    );
    return c.json({ ok: true });
  });

  app.get("/api/store/projects/:id/sample-field-revisions", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "annotation.read_own", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    if (await isVerification(projectId)) return c.json({ error: "use_verify_api" }, 409);
    const itemId = c.req.query("itemId");
    const rows = itemId
      ? await db.all<{ data_json: string }>(
          "SELECT data_json FROM sample_field_revisions WHERE project_id = ? AND item_id = ? ORDER BY created_at ASC",
          [projectId, itemId]
        )
      : await db.all<{ data_json: string }>(
          "SELECT data_json FROM sample_field_revisions WHERE project_id = ? ORDER BY created_at ASC",
          [projectId]
        );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.put("/api/store/threads/:id", async (c) => {
    const body = (await c.req.json()) as Thread;
    const guard = await enforceNeed(c, "comment.create", {
      kind: "item",
      projectId: body.projectId
    });
    if (!guard.ok) return guard.response;
    if (await isVerification(body.projectId)) return c.json({ error: "use_verify_api" }, 409);
    const { actor } = guard;
    try {
      await db.tx(function* (q) {
        const row = (yield q.get<{ data_json: string }>("SELECT data_json FROM threads WHERE id = ?", [body.id])) as
          | { data_json: string }
          | undefined;
        const existing = row ? (JSON.parse(row.data_json) as Thread) : null;
        if (existing && existing.itemId !== body.itemId) throw new WrongProjectError();
        let next = body;
        if (actor) {
          // Comments are append-only: keep what is stored and add new ones under the signed-in author.
          const kept = existing?.comments ?? [];
          const seen = new Set(kept.map((m) => m.id));
          const added = (body.comments ?? [])
            .filter((m) => !seen.has(m.id))
            .map((m) => ({ ...m, authorId: actor.id }));
          const manager = actor.role === "admin" || actor.role === "organizer";
          const starter = kept[0]?.authorId ?? actor.id;
          // The place in the text never moves. Only whoever started it or an organizer can finish it, and only organizers pick rules.
          next = { ...(existing ?? body), comments: [...kept, ...added] };
          const mayFinish = manager || starter === actor.id;
          next.doneAt = added.length > 0 ? null : mayFinish && body.doneAt !== undefined ? body.doneAt : (existing?.doneAt ?? null);
          const published = existing?.rule?.version != null;
          next.rule = manager && !published && body.rule !== undefined ? body.rule : (existing?.rule ?? null);
        }
        yield* upsertInProject(q, "threads", next, { item_id: next.itemId });
      });
      return c.json({ ok: true });
    } catch (err) {
      if (err instanceof WrongProjectError) return c.json({ error: "belongs_to_other_project" }, 409);
      throw err;
    }
  });

  app.get("/api/store/projects/:id/threads", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "annotation.read_own", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    if (await isVerification(projectId)) return c.json({ error: "use_verify_api" }, 409);
    const itemId = c.req.query("itemId");
    const rows = itemId
      ? await db.all<{ data_json: string }>(
          "SELECT data_json FROM threads WHERE project_id = ? AND item_id = ?",
          [projectId, itemId]
        )
      : await db.all<{ data_json: string }>("SELECT data_json FROM threads WHERE project_id = ?", [
          projectId
        ]);
    const visible = await othersVisible(guard.actor, projectId);
    // Before answering a row, people still see what they wrote on it themselves.
    const mine = guard.actor?.id;
    const readable = rows
      .map((r) => JSON.parse(r.data_json) as Thread)
      .map((th) => (visible(th.itemId) ? th : { ...th, comments: th.comments.filter((m) => m.authorId === mine) }))
      .filter((th) => th.comments.length > 0);
    return c.json(readable);
  });

  app.put("/api/store/recipes/:id", async (c) => {
    const body = (await c.req.json()) as { id: string; projectId: string; version: number };
    const guard = await enforceNeed(c, "schema.manage", { kind: "project", projectId: body.projectId });
    if (!guard.ok) return guard.response;
    return saveInProject(c, "import_recipes", [body], { version: body.version });
  });

  app.get("/api/store/projects/:id/recipes", async (c) => {
    const projectId = c.req.param("id");
    const verifying = await isVerification(projectId);
    const guard = await enforceNeed(c, verifying ? "schema.manage" : "annotation.read_own", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const rows = await db.all<{ data_json: string }>(
      "SELECT data_json FROM import_recipes WHERE project_id = ? ORDER BY version ASC",
      [projectId]
    );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  app.post("/api/store/quarantine/bulk", async (c) => {
    const authed = await requireAuth(c);
    if (!authed.ok) return authed.response;
    const rows = (await c.req.json()) as ProjectRow[];
    if (!Array.isArray(rows)) return c.json({ error: "invalid_request" }, 400);
    for (const projectId of new Set(rows.map((r) => r.projectId ?? ""))) {
      const guard = await enforceNeed(c, "item.upload", { kind: "project", projectId });
      if (!guard.ok) return guard.response;
    }
    return saveInProject(c, "quarantine_rows", rows);
  });

  app.get("/api/store/projects/:id/quarantine", async (c) => {
    const projectId = c.req.param("id");
    const guard = await enforceNeed(c, "item.upload", { kind: "project", projectId });
    if (!guard.ok) return guard.response;
    const rows = await db.all<{ data_json: string }>(
      "SELECT data_json FROM quarantine_rows WHERE project_id = ?",
      [projectId]
    );
    return c.json(rows.map((r) => JSON.parse(r.data_json)));
  });

  registerPasskeyRoutes(
    app,
    db,
    async (c) => {
      const authRes = await requireAuth(c, { allowPendingTotp: true });
      if (!authRes.ok || authRes.bypassed || !authRes.user || !authRes.session) return null;
      return { userId: authRes.user.id, sessionId: authRes.session.id };
    },
    opts.authConfig.publicUrl
  );

  registerScaleRoutes(app, {
    db,
    guard: (c, action, projectId) => enforceNeed(c, action, { kind: "project", projectId }),
    signedInManager: async (c) => {
      const authRes = await requireAuth(c);
      if (!authRes.ok) return authRes;
      if (authRes.bypassed) return { ok: true, actor: null };
      if (authRes.user.role !== "admin" && authRes.user.role !== "organizer") {
        return { ok: false, response: c.json({ error: "forbidden" }, 403) };
      }
      return { ok: true, actor: authRes.actor };
    },
    ...(opts.files ? { files: opts.files } : {}),
    addMember: async (projectId, actor) => {
      const existing = await db.get("SELECT id FROM members WHERE project_id = ? AND data_json LIKE ?", [projectId, `%"userId":"${actor.id}"%`]);
      if (existing) return;
      const project = await db.get<{ data_json: string }>("SELECT data_json FROM projects WHERE id = ?", [projectId]);
      const workspaceId = project ? (JSON.parse(project.data_json) as Project).workspaceId : "";
      const member = {
        id: createId(),
        projectId,
        workspaceId,
        userId: actor.id,
        displayName: actor.id,
        email: null,
        role: actor.role,
        active: true,
        createdAt: new Date().toISOString()
      };
      await db.run("INSERT INTO members (id, project_id, data_json) VALUES (?, ?, ?)", [member.id, projectId, JSON.stringify(member)]);
    }
  });

  registerVerifyRoutes(app, {
    db,
    hmacKey,
    guard: (c, action, projectId) =>
      enforceNeed(
        c,
        action,
        action === "decision.create" ? { kind: "item", projectId } : { kind: "project", projectId }
      ),
    ...(opts.files ? { files: opts.files } : {})
  });

  // ---- Optional built SPA static asset serving (apps/web/dist)
  if (staticRoot && existsSync(staticRoot)) {
    app.get("*", (c) => {
      const urlPath = new URL(c.req.url).pathname;
      if (urlPath.startsWith("/api/")) {
        return c.json({ error: "not_found" }, 404);
      }
      const rel = urlPath === "/" ? "index.html" : urlPath.replace(/^\/+/, "");
      const candidate = resolve(staticRoot, rel);
      // Guard against path traversal outside staticRoot
      if (candidate.startsWith(staticRoot + sep) && existsSync(candidate) && statSync(candidate).isFile()) {
        const mime = MIME_BY_EXT[extname(candidate).toLowerCase()] ?? "application/octet-stream";
        const hashed = rel.startsWith("assets/");
        return new Response(readFileSync(candidate), {
          status: 200,
          headers: {
            "content-type": mime,
            "cache-control": hashed ? "public, max-age=31536000, immutable" : "no-cache"
          }
        });
      }
      const fallback = join(staticRoot, "index.html");
      if (existsSync(fallback)) {
        return new Response(readFileSync(fallback), {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache" }
        });
      }
      return c.json({ error: "not_found" }, 404);
    });
  }

  return app;
}
