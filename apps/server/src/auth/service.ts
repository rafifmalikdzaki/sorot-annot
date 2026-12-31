import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  scryptSync,
  timingSafeEqual
} from "node:crypto";
import nodemailer from "nodemailer";
import type { Role } from "@sorot/core";
import type { DbPort } from "../db/port.js";

/**
 * AuthProvider extension slot for future Passkey (WebAuthn) and campus SSO integrations.
 * Note (NIST SP 800-63B-4): email magic-link/OTP is NOT a phishing-resistant or strong factor.
 */
export interface AuthProvider {
  readonly id: "email" | "password" | "passkey" | "sso";
  readonly available: boolean;
}

const MIN_PASSWORD_LENGTH = 15;
/** The first ones anybody would try. */
const LOCAL_BREACHED_PASSWORDS = new Set([
  "12345678",
  "123456789",
  "1234567890",
  "87654321",
  "11111111",
  "00000000",
  "88888888",
  "password",
  "password1",
  "password123",
  "passw0rd",
  "qwertyui",
  "qwerty123",
  "qwertyuiop",
  "1q2w3e4r",
  "abcd1234",
  "abc12345",
  "admin123",
  "iloveyou",
  "indonesia",
  "indonesia123",
  "bismillah",
  "bismillah123",
  "rahasia123",
  "katasandi",
  "123456789012345",
  "password1234567",
  "qwertyuiopasdfg",
  "iloveyouiloveyou",
  "correcthorsebatterystaple"
]);

export function hashToken(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function hashPasswordScrypt(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPasswordScrypt(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(hexHash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Checked when the account does not exist, so response time never reveals who has one. */
const NO_ACCOUNT_HASH = hashPasswordScrypt(randomBytes(16).toString("hex"));

const RESET_LINK_MS = 24 * 60 * 60_000;
const MAX_TRIES = 10;
const TRY_WINDOW_MS = 15 * 60_000;

/** The sign-in name doubles as the address for email codes when it is one. */
const asEmail = (name: string) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(name) ? name : null);

export interface PasswordCheckResult {
  ok: boolean;
  code?: "passwordShort" | "passwordTooLong" | "passwordBreached" | "passwordContainsName";
}

export function validatePasswordPolicy(
  password: string,
  username: string,
  options: { breachedSet?: ReadonlySet<string> } = {}
): PasswordCheckResult {
  const len = Array.from(password).length;
  if (len < MIN_PASSWORD_LENGTH) return { ok: false, code: "passwordShort" };
  if (len > 128) return { ok: false, code: "passwordTooLong" };

  const lower = password.toLowerCase();
  if (lower.includes("sorot")) return { ok: false, code: "passwordContainsName" };
  const uname = username.trim().toLowerCase();
  if (uname.length >= 3 && lower.includes(uname)) {
    return { ok: false, code: "passwordContainsName" };
  }

  const breached = options.breachedSet ?? LOCAL_BREACHED_PASSWORDS;
  if (breached.has(lower.replace(/\s+/g, ""))) {
    return { ok: false, code: "passwordBreached" };
  }
  return { ok: true };
}

export function encryptSecret(plaintext: string, serverSecret: string): string {
  const key = createHash("sha256").update(serverSecret).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}.${tag.toString("hex")}.${enc.toString("hex")}`;
}

export function decryptSecret(encoded: string, serverSecret: string): string {
  const [ivHex, tagHex, encHex] = encoded.split(".");
  if (!ivHex || !tagHex || !encHex) throw new Error("Invalid encrypted secret");
  const key = createHash("sha256").update(serverSecret).digest();
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  const dec = Buffer.concat([decipher.update(Buffer.from(encHex, "hex")), decipher.final()]);
  return dec.toString("utf8");
}

/** RFC 6238 TOTP (6 digits, 30s step, HMAC-SHA1) */
export function computeTotpCode(secretHex: string, step: number): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac("sha1", Buffer.from(secretHex, "hex")).update(buf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const bin =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(bin % 1_000_000).padStart(6, "0");
}

export function generateRecoveryCodes(count = 10): { plain: string[]; hashes: string[] } {
  const plain: string[] = [];
  const hashes: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const code = `${randomBytes(4).toString("hex")}-${randomBytes(4).toString("hex")}`;
    plain.push(code);
    hashes.push(hashToken(code));
  }
  return { plain, hashes };
}

export const SESSION_POLICY: Record<Role, { idleMinutes: number; maxMinutes: number }> = {
  annotator: { idleMinutes: 24 * 60, maxMinutes: 30 * 24 * 60 },
  reviewer: { idleMinutes: 24 * 60, maxMinutes: 30 * 24 * 60 },
  organizer: { idleMinutes: 12 * 60, maxMinutes: 7 * 24 * 60 },
  admin: { idleMinutes: 30, maxMinutes: 12 * 60 }
};

export interface MailSender {
  sendLoginChallenge(to: string, link: string, otp: string, deviceLabel: string): Promise<void>;
  sendTest(to: string): Promise<void>;
}

export function createNodemailerSender(smtpUrl: string, from: string): MailSender {
  const transporter = nodemailer.createTransport(smtpUrl);
  return {
    async sendLoginChallenge(to, link, otp, deviceLabel) {
      const now = new Date().toISOString();
      await transporter.sendMail({
        from,
        to,
        subject: "Sorot — Link & kode masuk",
        text: `Waktu: ${now}\nPerangkat: ${deviceLabel}\nKode 8 angka: ${otp}\nLink: ${link}\n\nAbaikan pesan ini kalau bukan kamu.`
      });
    },
    async sendTest(to) {
      await transporter.sendMail({
        from,
        to,
        subject: "Sorot — Tes email",
        text: "Pengaturan email SMTP Sorot berhasil."
      });
    }
  };
}

export interface AuthConfig {
  publicUrl: string;
  serverSecret: string;
  allowedDomains?: string[];
  allowedRedirectPaths?: string[];
  mailSender?: MailSender | null;
  /** Admins confirm sign-in with an authenticator app unless this is false (SOROT_ADMIN_2FA=off). */
  adminSecondStep?: boolean;
}

export interface SessionRecord {
  id: string;
  user_id: string;
  token_hash: string;
  created_at: string;
  last_seen_at: string;
  device_label: string;
  area_hint: string | null;
  auth_method: string;
  aal: number;
  recent_auth_at: string;
  revoked_at: string | null;
}

export interface UserRecord {
  id: string;
  username: string | null;
  email: string | null;
  email_verified: number;
  password_hash: string | null;
  role: Role;
  totp_secret_enc: string | null;
  totp_enabled: number;
  totp_last_step: number | null;
  active: number;
  created_at: string;
}

export function isAllowedRedirect(path: string, allowlist: readonly string[]): boolean {
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  return allowlist.includes(path);
}

export function createAuthService(db: DbPort, cfg: AuthConfig) {
  const baseUrl = cfg.publicUrl.replace(/\/$/, "");
  const allowedRedirects = cfg.allowedRedirectPaths ?? ["/", "/home", "/work", "/review", "/results"];

  return {
    providers(): AuthProvider[] {
      return [
        { id: "password", available: true },
        { id: "email", available: Boolean(cfg.mailSender) },
        { id: "passkey", available: false },
        { id: "sso", available: false }
      ];
    },

    allowedRedirects,

    async createUser(input: {
      id: string;
      username?: string;
      email?: string;
      password?: string;
      role: Role;
    }): Promise<{ userId: string; recoveryCodes?: string[] }> {
      if (input.password) {
        const chk = validatePasswordPolicy(input.password, input.username ?? input.email ?? "");
        if (!chk.ok) throw new Error(chk.code ?? "invalid_password");
      }
      const pwHash = input.password ? hashPasswordScrypt(input.password) : null;
      const now = new Date().toISOString();
      await db.run(
        `INSERT INTO users (id, username, email, email_verified, password_hash, role, active, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          input.id,
          input.username?.toLowerCase() ?? null,
          input.email?.toLowerCase() ?? null,
          input.email && !input.password ? 0 : 0,
          pwHash,
          input.role,
          now
        ]
      );
      return { userId: input.id };
    },

    /**
     * Requests a unified magic-link (128-bit fragment token) + 8-digit CSPRNG OTP.
     * Always returns the exact same generic message regardless of whether the email exists.
     */
    async requestEmailChallenge(
      rawEmail: string,
      deviceLabel: string,
      ip: string
    ): Promise<{ message: string; debug?: { token: string; otp: string; link: string } }> {
      const email = rawEmail.trim().toLowerCase();
      const emailHash = hashToken(email);
      const now = new Date();
      const nowIso = now.toISOString();
      const expiresAt = new Date(now.getTime() + 10 * 60 * 1000).toISOString();

      // Rate-limit: 5 per email/hour, 300 per IP/hour (atomic upsert)
      const hourBucket = nowIso.slice(0, 13);
      const addrKey = `mail:${emailHash}:${hourBucket}`;
      const ipKey = `mailip:${hashToken(ip)}:${hourBucket}`;
      const addrCount = await db.tx(function* (q) {
        const r = (yield q.get<{ count: number }>(
          `INSERT INTO rate_counters (key, count, window_start) VALUES (?, 1, ?)
           ON CONFLICT(key) DO UPDATE SET count = rate_counters.count + 1
           RETURNING count`,
          [addrKey, nowIso]
        )) as { count: number } | undefined;
        return Number(r?.count ?? 1);
      });
      const ipCount = await db.tx(function* (q) {
        const r = (yield q.get<{ count: number }>(
          `INSERT INTO rate_counters (key, count, window_start) VALUES (?, 1, ?)
           ON CONFLICT(key) DO UPDATE SET count = rate_counters.count + 1
           RETURNING count`,
          [ipKey, nowIso]
        )) as { count: number } | undefined;
        return Number(r?.count ?? 1);
      });

      const generic = { message: "Kalau email ini terdaftar, ada pesan masuk" };
      if (addrCount > 5 || ipCount > 300) {
        return generic;
      }

      const user = await db.get<UserRecord>("SELECT * FROM users WHERE email = ? AND active = 1", [email]);
      if (!user) {
        // Equalize timing slightly with unused hash work
        hashToken(randomBytes(16).toString("hex"));
        return generic;
      }

      // Check 60s resend cooldown
      const latest = await db.get<{ created_at: string }>(
        "SELECT created_at FROM login_challenges WHERE email_hash = ? ORDER BY created_at DESC LIMIT 1",
        [emailHash]
      );
      if (latest && now.getTime() - new Date(latest.created_at).getTime() < 60_000) {
        return generic;
      }

      // 128-bit link token (fragment #token=...) and 8-digit CSPRNG OTP
      const token = randomBytes(16).toString("base64url");
      const otp = String(randomInt(0, 100_000_000)).padStart(8, "0");
      const link = `${baseUrl}/masuk#token=${token}`;

      await db.tx(function* (q) {
        // Invalidate previous unused challenges for this email
        yield q.run(
          "UPDATE login_challenges SET used_at = ? WHERE email_hash = ? AND used_at IS NULL",
          [nowIso, emailHash]
        );
        yield q.run(
          `INSERT INTO login_challenges (id, email_hash, token_hash, code_hash, attempts, expires_at, used_at, device_label, created_at)
           VALUES (?, ?, ?, ?, 0, ?, NULL, ?, ?)`,
          [randomBytes(16).toString("hex"), emailHash, hashToken(token), hashToken(otp), expiresAt, deviceLabel, nowIso]
        );
      });

      if (cfg.mailSender) {
        await cfg.mailSender.sendLoginChallenge(email, link, otp, deviceLabel);
      }

      return { ...generic, debug: { token, otp, link } };
    },

    /**
     * Atomically redeems a magic-link token OR 8-digit OTP.
     * Mutual invalidation: consuming either invalidates the other immediately.
     */
    async redeemChallenge(input: {
      token?: string;
      email?: string;
      otp?: string;
      deviceLabel: string;
    }): Promise<{ ok: true; sessionToken: string; sessionId: string; user: UserRecord } | { ok: false; code: string }> {
      const nowIso = new Date().toISOString();
      const normalizedOtp = input.otp?.replace(/\s+/g, "");

      const txResult = await db.tx(function* (q) {
        let ch:
          | {
              id: string;
              email_hash: string;
              token_hash: string;
              code_hash: string;
              attempts: number;
              expires_at: string;
              used_at: string | null;
            }
          | undefined;

        if (input.token) {
          ch = (yield q.get(
            "SELECT * FROM login_challenges WHERE token_hash = ? AND used_at IS NULL",
            [hashToken(input.token)]
          )) as typeof ch;
        } else if (input.email && normalizedOtp) {
          const emailHash = hashToken(input.email.trim().toLowerCase());
          ch = (yield q.get(
            "SELECT * FROM login_challenges WHERE email_hash = ? AND used_at IS NULL ORDER BY created_at DESC LIMIT 1",
            [emailHash]
          )) as typeof ch;
        }

        if (!ch) return { ok: false as const, code: "invalid_or_used" };
        if (ch.expires_at < nowIso) {
          yield q.run("UPDATE login_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL", [
            nowIso,
            ch.id
          ]);
          return { ok: false as const, code: "expired" };
        }

        if (normalizedOtp !== undefined && !input.token) {
          const matches = ch.code_hash === hashToken(normalizedOtp);
          if (!matches) {
            const nextAttempts = ch.attempts + 1;
            if (nextAttempts >= 5) {
              yield q.run(
                "UPDATE login_challenges SET attempts = ?, used_at = ? WHERE id = ?",
                [nextAttempts, nowIso, ch.id]
              );
              return { ok: false as const, code: "too_many_attempts" };
            }
            yield q.run("UPDATE login_challenges SET attempts = ? WHERE id = ?", [
              nextAttempts,
              ch.id
            ]);
            return { ok: false as const, code: "wrong_code" };
          }
        }

        // Atomic single-use claim: only one concurrent caller can win changes === 1
        const claimed = (yield q.run(
          "UPDATE login_challenges SET used_at = ? WHERE id = ? AND used_at IS NULL",
          [nowIso, ch.id]
        )) as { changes: number };
        if (claimed.changes !== 1) {
          return { ok: false as const, code: "already_used" };
        }

        const users = (yield q.all<UserRecord>("SELECT * FROM users WHERE active = 1")) as UserRecord[];
        const user = users.find((u) => u.email && hashToken(u.email) === ch!.email_hash);
        if (!user) return { ok: false as const, code: "invalid_or_used" };

        yield q.run("UPDATE users SET email_verified = 1 WHERE id = ?", [user.id]);

        const sessionToken = randomBytes(32).toString("base64url");
        const sessionId = randomBytes(16).toString("hex");
        yield q.run(
          `INSERT INTO sessions (id, user_id, token_hash, created_at, last_seen_at, device_label, area_hint, auth_method, aal, recent_auth_at, revoked_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 1, ?, NULL)`,
          [
            sessionId,
            user.id,
            hashToken(sessionToken),
            nowIso,
            nowIso,
            input.deviceLabel,
            input.token ? "magic_link" : "otp",
            nowIso
          ]
        );
        return { ok: true as const, sessionToken, sessionId, user };
      });

      return txResult;
    },

    async signInWithPassword(
      rawUsername: string,
      password: string,
      deviceLabel: string
    ): Promise<
      | { ok: true; sessionToken: string; sessionId: string; user: UserRecord; requiresTotp: boolean }
      | { ok: false; code: "invalidCredentials"; retryAfterMs?: number }
    > {
      const uname = rawUsername.trim().toLowerCase();
      const failKey = `pwfail:${hashToken(uname)}`;
      const now = Date.now();
      const nowIso = new Date(now).toISOString();

      // Check progressive per-account backoff (never locks out known devices permanently)
      const failRow = await db.get<{ count: number; window_start: string }>(
        "SELECT count, window_start FROM rate_counters WHERE key = ?",
        [failKey]
      );
      if (failRow && failRow.count >= 5) {
        const elapsed = now - new Date(failRow.window_start).getTime();
        // Decay automatically after 15 minutes
        if (elapsed < 15 * 60_000) {
          const backoffMs = Math.min(30_000, 500 * 2 ** Math.min(failRow.count - 5, 6));
          if (elapsed < backoffMs) {
            return { ok: false, code: "invalidCredentials", retryAfterMs: backoffMs - elapsed };
          }
        }
      }

      const user = await db.get<UserRecord>(
        "SELECT * FROM users WHERE (username = ? OR (email = ? AND email_verified = 1)) AND active = 1",
        [uname, uname]
      );
      const passwordOk = verifyPasswordScrypt(password, user?.password_hash ?? NO_ACCOUNT_HASH);
      if (!user || !user.password_hash || !passwordOk) {
        await db.tx(function* (q) {
          yield q.run(
            `INSERT INTO rate_counters (key, count, window_start) VALUES (?, 1, ?)
             ON CONFLICT(key) DO UPDATE SET count = rate_counters.count + 1, window_start = excluded.window_start`,
            [failKey, nowIso]
          );
        });
        return { ok: false, code: "invalidCredentials" };
      }

      // Reset failure counter on successful password verification
      await db.run("DELETE FROM rate_counters WHERE key = ?", [failKey]);

      const sessionToken = randomBytes(32).toString("base64url");
      const sessionId = randomBytes(16).toString("hex");
      const requiresTotp = this.needsSecondStep(user);

      await db.run(
        `INSERT INTO sessions (id, user_id, token_hash, created_at, last_seen_at, device_label, area_hint, auth_method, aal, recent_auth_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, 'password', 1, ?, NULL)`,
        [sessionId, user.id, hashToken(sessionToken), nowIso, nowIso, deviceLabel, nowIso]
      );
      return { ok: true, sessionToken, sessionId, user, requiresTotp };
    },

    /** DB-backed per-request session lookup (zero cookie cache so revocations apply instantly). */
    async verifySession(rawToken: string | null | undefined): Promise<{
      session: SessionRecord;
      user: UserRecord;
    } | null> {
      if (!rawToken) return null;
      const session = await db.get<SessionRecord>(
        "SELECT * FROM sessions WHERE token_hash = ? AND revoked_at IS NULL",
        [hashToken(rawToken)]
      );
      if (!session) return null;
      const user = await db.get<UserRecord>("SELECT * FROM users WHERE id = ? AND active = 1", [
        session.user_id
      ]);
      if (!user) return null;

      const pol = SESSION_POLICY[user.role];
      const now = Date.now();
      const idleMs = now - new Date(session.last_seen_at).getTime();
      const totalMs = now - new Date(session.created_at).getTime();
      if (idleMs > pol.idleMinutes * 60_000 || totalMs > pol.maxMinutes * 60_000) {
        await db.run("UPDATE sessions SET revoked_at = ? WHERE id = ?", [
          new Date().toISOString(),
          session.id
        ]);
        return null;
      }

      await db.run("UPDATE sessions SET last_seen_at = ? WHERE id = ?", [
        new Date().toISOString(),
        session.id
      ]);
      return { session, user };
    },

    async revokeSession(sessionId: string): Promise<void> {
      await db.run("UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL", [
        new Date().toISOString(),
        sessionId
      ]);
    },

    async revokeOtherSessions(userId: string, keepSessionId: string): Promise<void> {
      await db.run(
        "UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL",
        [new Date().toISOString(), userId, keepSessionId]
      );
    },

    async setupTotp(userId: string): Promise<{ secretHex: string; recoveryCodes: string[] }> {
      const secretHex = randomBytes(20).toString("hex");
      const enc = encryptSecret(secretHex, cfg.serverSecret);
      const { plain, hashes } = generateRecoveryCodes(10);
      await db.tx(function* (q) {
        yield q.run("UPDATE users SET totp_secret_enc = ?, totp_enabled = 0, totp_last_step = NULL WHERE id = ?", [
          enc,
          userId
        ]);
        yield q.run("DELETE FROM recovery_codes WHERE user_id = ?", [userId]);
        for (const h of hashes) {
          yield q.run(
            "INSERT INTO recovery_codes (id, user_id, code_hash, used_at) VALUES (?, ?, ?, NULL)",
            [randomBytes(8).toString("hex"), userId, h]
          );
        }
      });
      return { secretHex, recoveryCodes: plain };
    },

    needsSecondStep(user: { role: string }, session?: { aal: number }): boolean {
      return cfg.adminSecondStep !== false && user.role === "admin" && (session?.aal ?? 1) < 2;
    },

    /** Counts a try before checking it, so parallel guesses cannot slip past the limit. */
    async allowTry(kind: "2fa" | "pwchange" | "resetreq" | "login" | "invite", who: string, max = MAX_TRIES): Promise<boolean> {
      const now = Date.now();
      const row = await db.get<{ count: number }>(
        `INSERT INTO rate_counters (key, count, window_start) VALUES (?, 1, ?)
         ON CONFLICT(key) DO UPDATE SET
           count = CASE WHEN rate_counters.window_start < ? THEN 1 ELSE rate_counters.count + 1 END,
           window_start = CASE WHEN rate_counters.window_start < ? THEN excluded.window_start ELSE rate_counters.window_start END
         RETURNING count`,
        [
          `${kind}:${who}`,
          new Date(now).toISOString(),
          new Date(now - TRY_WINDOW_MS).toISOString(),
          new Date(now - TRY_WINDOW_MS).toISOString()
        ]
      );
      return Number(row?.count ?? 0) <= max;
    },

    async clearTries(kind: "2fa" | "pwchange", userId: string): Promise<void> {
      await db.run("DELETE FROM rate_counters WHERE key = ?", [`${kind}:${userId}`]);
    },

    async verifyTotp(userId: string, sessionId: string, code: string): Promise<boolean> {
      const user = await db.get<UserRecord>("SELECT * FROM users WHERE id = ?", [userId]);
      if (!user || !user.totp_secret_enc) return false;
      const secretHex = decryptSecret(user.totp_secret_enc, cfg.serverSecret);
      const step = Math.floor(Date.now() / 30_000);
      const candidates = [step - 1, step, step + 1];

      for (const s of candidates) {
        if (user.totp_last_step !== null && s <= user.totp_last_step) continue;
        if (computeTotpCode(secretHex, s) === code.replace(/\s+/g, "")) {
          const nowIso = new Date().toISOString();
          // The first correct code turns the authenticator on; each code works once.
          const used = await db.run(
            "UPDATE users SET totp_last_step = ?, totp_enabled = 1 WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)",
            [s, userId, s]
          );
          if (used.changes !== 1) return false;
          await db.run("UPDATE sessions SET aal = 2, recent_auth_at = ? WHERE id = ?", [
            nowIso,
            sessionId
          ]);
          return true;
        }
      }
      return false;
    },

    /** Leaves a note for whoever may reset this account. Says nothing about whether it exists. */
    async requestPasswordReset(email: string): Promise<void> {
      const name = email.trim().toLowerCase();
      const user = await db.get<{ id: string }>(
        "SELECT id FROM users WHERE (username = ? OR email = ?) AND active = 1",
        [name, name]
      );
      if (!user) return;
      await db.run(
        "INSERT INTO auth_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [`resetreq:${user.id}`, new Date().toISOString()]
      );
    },

    /** Closes the request and cancels any reset link made for it. */
    async dismissResetRequest(userId: string): Promise<void> {
      await db.run("DELETE FROM auth_meta WHERE key IN (?, ?)", [`resetreq:${userId}`, `pwreset:${userId}`]);
    },

    /** Open requests by user, and whether a link that still works was already made for them. */
    async resetRequests(): Promise<Map<string, { at: string; linkCreated: boolean }>> {
      const rows = await db.all<{ key: string; value: string }>(
        "SELECT key, value FROM auth_meta WHERE key LIKE 'resetreq:%' OR key LIKE 'pwreset:%'"
      );
      const values = new Map(rows.map((r) => [r.key, r.value]));
      const now = new Date().toISOString();
      const open = new Map<string, { at: string; linkCreated: boolean }>();
      for (const [key, at] of values) {
        if (!key.startsWith("resetreq:")) continue;
        const userId = key.slice("resetreq:".length);
        const link = values.get(`pwreset:${userId}`);
        open.set(userId, { at, linkCreated: !!link && (JSON.parse(link) as { expiresAt: string }).expiresAt > now });
      }
      return open;
    },

    /**
     * A one-time link to choose a new password. Asking again gives the same link while it still has an hour left,
     * so a link already sent keeps working. It is derived from the server secret; the database holds only its hash.
     */
    async createPasswordReset(userId: string): Promise<{ url: string; expiresAt: string }> {
      const key = `pwreset:${userId}`;
      const tokenFor = (nonce: string) =>
        `${userId}.${createHmac("sha256", cfg.serverSecret).update(`${key}:${nonce}`).digest("base64url")}`;
      return db.tx(function* (q) {
        const meta = (yield q.get<{ value: string }>("SELECT value FROM auth_meta WHERE key = ?", [key])) as
          | { value: string }
          | undefined;
        const saved = meta ? (JSON.parse(meta.value) as { hash: string; expiresAt: string; nonce?: string }) : null;
        const reusable =
          saved?.nonce !== undefined &&
          saved.hash === hashToken(tokenFor(saved.nonce)) &&
          Date.parse(saved.expiresAt) > Date.now() + 60 * 60_000;
        if (saved?.nonce !== undefined && reusable) {
          return { url: `${baseUrl}/reset#token=${tokenFor(saved.nonce)}`, expiresAt: saved.expiresAt };
        }
        const nonce = randomBytes(16).toString("hex");
        const expiresAt = new Date(Date.now() + RESET_LINK_MS).toISOString();
        yield q.run(
          "INSERT INTO auth_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
          [key, JSON.stringify({ hash: hashToken(tokenFor(nonce)), expiresAt, nonce })]
        );
        return { url: `${baseUrl}/reset#token=${tokenFor(nonce)}`, expiresAt };
      });
    },

    /** Signs the person out everywhere. They sign in again, so a second factor still applies. */
    async redeemPasswordReset(
      token: string,
      password: string
    ): Promise<{ ok: true; user: UserRecord } | { ok: false; code: string }> {
      const userId = token.split(".")[0] ?? "";
      const key = `pwreset:${userId}`;
      const meta = await db.get<{ value: string }>("SELECT value FROM auth_meta WHERE key = ?", [key]);
      const saved = meta ? (JSON.parse(meta.value) as { hash: string; expiresAt: string }) : null;
      if (!meta || saved?.hash !== hashToken(token)) return { ok: false, code: "invalid_or_used" };
      if (saved.expiresAt < new Date().toISOString()) return { ok: false, code: "expired" };
      const user = await db.get<UserRecord>("SELECT * FROM users WHERE id = ? AND active = 1", [userId]);
      if (!user) return { ok: false, code: "invalid_or_used" };
      const policy = validatePasswordPolicy(password, user.username ?? "");
      if (!policy.ok) return { ok: false, code: policy.code ?? "invalid_password" };
      const pwHash = hashPasswordScrypt(password);
      const done = await db.tx(function* (q) {
        const used = (yield q.run("DELETE FROM auth_meta WHERE key = ? AND value = ?", [key, meta.value])) as { changes: number };
        if (used.changes !== 1) return false;
        yield q.run("UPDATE users SET password_hash = ? WHERE id = ?", [pwHash, userId]);
        yield q.run("DELETE FROM auth_meta WHERE key = ?", [`resetreq:${userId}`]);
        yield q.run("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL", [new Date().toISOString(), userId]);
        yield q.run("DELETE FROM rate_counters WHERE key = ?", [`pwfail:${hashToken(user.username ?? "")}`]);
        return true;
      });
      return done ? { ok: true, user } : { ok: false, code: "invalid_or_used" };
    },

    /** Someone who just proved they own the email may set a password without the old one. */
    maySkipCurrentPassword(session: SessionRecord): boolean {
      return ["otp", "magic_link"].includes(session.auth_method) && this.hasRecentAuth(session, 10);
    },

    async changePassword(
      user: UserRecord,
      session: SessionRecord,
      current: string,
      next: string
    ): Promise<{ ok: true } | { ok: false; code: string }> {
      if (!this.maySkipCurrentPassword(session)) {
        if (!(await this.allowTry("pwchange", user.id))) return { ok: false, code: "too_many_attempts" };
        if (!user.password_hash || !verifyPasswordScrypt(current, user.password_hash)) {
          return { ok: false, code: "wrong_password" };
        }
        await this.clearTries("pwchange", user.id);
      }
      const policy = validatePasswordPolicy(next, user.username ?? "");
      if (!policy.ok) return { ok: false, code: policy.code ?? "invalid_password" };
      await db.run("UPDATE users SET password_hash = ? WHERE id = ?", [hashPasswordScrypt(next), user.id]);
      await this.dismissResetRequest(user.id);
      await this.revokeOtherSessions(user.id, session.id);
      return { ok: true };
    },

    async assertNotLastAdmin(userId: string): Promise<boolean> {
      const admins = await db.all<{ id: string }>(
        "SELECT id FROM users WHERE role = 'admin' AND active = 1"
      );
      if (admins.length <= 1 && admins.some((a) => a.id === userId)) {
        return false;
      }
      return true;
    },

    async createInvitation(input: {
      projectId: string;
      email: string | null;
      role: Role;
    }): Promise<{ id: string; token: string; expiresAt: string }> {
      if (input.email && cfg.allowedDomains && cfg.allowedDomains.length > 0) {
        const domain = input.email.split("@")[1]?.toLowerCase() ?? "";
        if (!cfg.allowedDomains.map((d) => d.toLowerCase()).includes(domain)) {
          throw new Error("domain_not_allowed");
        }
      }
      const token = randomBytes(16).toString("base64url");
      const id = randomBytes(12).toString("hex");
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await db.run(
        `INSERT INTO invitations (id, project_id, email, role, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.projectId,
          input.email?.toLowerCase() ?? null,
          input.role,
          hashToken(token),
          expiresAt,
          now.toISOString()
        ]
      );
      return { id, token, expiresAt };
    },

    async createAgentToken(input: {
      projectId: string;
      name: string;
      scopes: string[];
      ttlDays?: number;
    }): Promise<{ id: string; rawToken: string; expiresAt: string }> {
      const id = randomBytes(12).toString("hex");
      const rawToken = `sorot_${randomBytes(24).toString("base64url")}`;
      const expiresAt = new Date(
        Date.now() + (input.ttlDays ?? 30) * 24 * 60 * 60 * 1000
      ).toISOString();
      await db.run(
        `INSERT INTO agent_tokens (id, project_id, name, token_hash, scopes_json, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, input.projectId, input.name, hashToken(rawToken), JSON.stringify(input.scopes), expiresAt, new Date().toISOString()]
      );
      return { id, rawToken, expiresAt };
    },

    async listAgentTokens(projectId?: string): Promise<
      Array<{
        id: string;
        projectId: string;
        name: string;
        scopes: string[];
        expiresAt: string;
        revokedAt: string | null;
        createdAt: string;
      }>
    > {
      const rows = projectId
        ? await db.all<{
            id: string;
            project_id: string;
            name: string;
            scopes_json: string;
            expires_at: string;
            revoked_at: string | null;
            created_at: string;
          }>("SELECT id, project_id, name, scopes_json, expires_at, revoked_at, created_at FROM agent_tokens WHERE project_id = ? ORDER BY created_at DESC", [projectId])
        : await db.all<{
            id: string;
            project_id: string;
            name: string;
            scopes_json: string;
            expires_at: string;
            revoked_at: string | null;
            created_at: string;
          }>("SELECT id, project_id, name, scopes_json, expires_at, revoked_at, created_at FROM agent_tokens ORDER BY created_at DESC");
      return rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        name: r.name,
        scopes: JSON.parse(r.scopes_json) as string[],
        expiresAt: r.expires_at,
        revokedAt: r.revoked_at,
        createdAt: r.created_at
      }));
    },

    async revokeAgentToken(id: string): Promise<void> {
      await db.run(
        "UPDATE agent_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
        [new Date().toISOString(), id]
      );
    },

    async redeemRecoveryCode(userId: string, sessionId: string, rawCode: string): Promise<boolean> {
      const clean = rawCode.trim().toLowerCase();
      const h = hashToken(clean);
      const nowIso = new Date().toISOString();
      const ok = await db.tx(function* (q) {
        const res = (yield q.run(
          "UPDATE recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL",
          [nowIso, userId, h]
        )) as { changes: number };
        if (res.changes !== 1) return false;
        yield q.run("UPDATE sessions SET aal = 2, recent_auth_at = ? WHERE id = ?", [
          nowIso,
          sessionId
        ]);
        return true;
      });
      return ok;
    },

    hasRecentAuth(session: SessionRecord, maxMinutes = 10): boolean {
      const elapsed = Date.now() - new Date(session.recent_auth_at).getTime();
      return elapsed <= maxMinutes * 60_000;
    },

    async reauthenticateWithPassword(
      userId: string,
      sessionId: string,
      password: string
    ): Promise<boolean> {
      const user = await db.get<UserRecord>("SELECT * FROM users WHERE id = ? AND active = 1", [userId]);
      if (!user || !user.password_hash || !verifyPasswordScrypt(password, user.password_hash)) {
        return false;
      }
      await db.run("UPDATE sessions SET recent_auth_at = ? WHERE id = ?", [
        new Date().toISOString(),
        sessionId
      ]);
      return true;
    },

    async listUserSessions(userId: string): Promise<
      Array<{
        id: string;
        deviceLabel: string;
        authMethod: string;
        aal: number;
        createdAt: string;
        lastSeenAt: string;
      }>
    > {
      const rows = await db.all<SessionRecord>(
        "SELECT * FROM sessions WHERE user_id = ? AND revoked_at IS NULL ORDER BY last_seen_at DESC",
        [userId]
      );
      return rows.map((s) => ({
        id: s.id,
        deviceLabel: s.device_label,
        authMethod: s.auth_method,
        aal: s.aal,
        createdAt: s.created_at,
        lastSeenAt: s.last_seen_at
      }));
    },

    async hasAnyAdmin(): Promise<boolean> {
      const row = await db.get<{ c: number }>(
        "SELECT COUNT(*) as c FROM users WHERE role = 'admin' AND active = 1"
      );
      return Number(row?.c ?? 0) > 0;
    },

    async createAdminSetupToken(): Promise<{ token: string; url: string; expiresAt: string }> {
      const token = randomBytes(24).toString("base64url");
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const payload = JSON.stringify({ hash: hashToken(token), expiresAt, used: false });
      await db.run(
        `INSERT INTO auth_meta (key, value) VALUES ('admin_setup_token', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [payload]
      );
      return { token, url: `${baseUrl}/setup-admin#token=${token}`, expiresAt };
    },

    async redeemAdminSetupToken(input: {
      token: string;
      username: string;
      password: string;
      deviceLabel: string;
    }): Promise<
      | { ok: true; sessionToken: string; sessionId: string; user: UserRecord }
      | { ok: false; code: string }
    > {
      const pwCheck = validatePasswordPolicy(input.password, input.username);
      if (!pwCheck.ok) return { ok: false, code: pwCheck.code ?? "invalid_password" };

      const nowIso = new Date().toISOString();
      const uname = input.username.trim().toLowerCase();
      if (uname.length < 2 || uname.length > 254) return { ok: false, code: "invalid_username" };

      return db.tx(function* (q) {
        const meta = (yield q.get<{ value: string }>(
          "SELECT value FROM auth_meta WHERE key = 'admin_setup_token'"
        )) as { value: string } | undefined;
        if (!meta) return { ok: false as const, code: "invalid_or_used" };

        const parsed = JSON.parse(meta.value) as { hash: string; expiresAt: string; used: boolean };
        if (parsed.hash !== hashToken(input.token)) return { ok: false as const, code: "invalid_or_used" };
        if (parsed.used) return { ok: false as const, code: "already_used" };
        if (parsed.expiresAt < nowIso) return { ok: false as const, code: "expired" };

        const existing = (yield q.get<UserRecord>("SELECT * FROM users WHERE username = ? OR email = ?", [uname, uname])) as
          | UserRecord
          | undefined;
        const pwHash = hashPasswordScrypt(input.password);
        let userId: string;
        if (existing) {
          userId = existing.id;
          yield q.run("UPDATE users SET password_hash = ?, role = 'admin', active = 1 WHERE id = ?", [
            pwHash,
            userId
          ]);
        } else {
          userId = `usr_${randomBytes(10).toString("hex")}`;
          yield q.run(
            `INSERT INTO users (id, username, email, email_verified, password_hash, role, active, created_at)
             VALUES (?, ?, ?, 0, ?, 'admin', 1, ?)`,
            [userId, uname, asEmail(uname), pwHash, nowIso]
          );
        }

        yield q.run("UPDATE auth_meta SET value = ? WHERE key = 'admin_setup_token'", [
          JSON.stringify({ ...parsed, used: true })
        ]);

        const sessionToken = randomBytes(32).toString("base64url");
        const sessionId = randomBytes(16).toString("hex");
        yield q.run(
          `INSERT INTO sessions (id, user_id, token_hash, created_at, last_seen_at, device_label, area_hint, auth_method, aal, recent_auth_at, revoked_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL, 'setup_token', 1, ?, NULL)`,
          [sessionId, userId, hashToken(sessionToken), nowIso, nowIso, input.deviceLabel, nowIso]
        );
        const user = (yield q.get<UserRecord>("SELECT * FROM users WHERE id = ?", [userId])) as UserRecord;
        return { ok: true as const, sessionToken, sessionId, user };
      });
    },

    async listInvitations(projectId: string): Promise<
      Array<{
        id: string;
        projectId: string;
        email: string | null;
        role: Role;
        expiresAt: string;
        acceptedAt: string | null;
        revokedAt: string | null;
        createdAt: string;
      }>
    > {
      const rows = await db.all<{
        id: string;
        project_id: string;
        email: string | null;
        role: Role;
        expires_at: string;
        accepted_at: string | null;
        revoked_at: string | null;
        created_at: string;
      }>(
        "SELECT id, project_id, email, role, expires_at, accepted_at, revoked_at, created_at FROM invitations WHERE project_id = ? ORDER BY created_at DESC",
        [projectId]
      );
      return rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        email: r.email,
        role: r.role,
        expiresAt: r.expires_at,
        acceptedAt: r.accepted_at,
        revokedAt: r.revoked_at,
        createdAt: r.created_at
      }));
    },

    async revokeInvitation(id: string, projectId: string): Promise<void> {
      await db.run(
        "UPDATE invitations SET revoked_at = ? WHERE id = ? AND project_id = ? AND revoked_at IS NULL AND accepted_at IS NULL",
        [new Date().toISOString(), id, projectId]
      );
    },

    /** The old link stops working. The new one keeps the same role and email, for another 7 days. */
    async refreshInvitation(id: string, projectId: string): Promise<{ id: string; token: string; expiresAt: string; email: string | null; role: Role } | null> {
      const row = await db.get<{ email: string | null; role: Role; accepted_at: string | null; revoked_at: string | null; expires_at: string }>(
        "SELECT email, role, accepted_at, revoked_at, expires_at FROM invitations WHERE id = ? AND project_id = ?",
        [id, projectId]
      );
      if (!row || row.accepted_at || row.revoked_at || row.expires_at <= new Date().toISOString()) return null;
      await this.revokeInvitation(id, projectId);
      const created = await this.createInvitation({ projectId, email: row.email, role: row.role });
      return { ...created, email: row.email, role: row.role };
    },

    async acceptInvitation(input: {
      token: string;
      username: string;
      password: string;
      displayName?: string;
      deviceLabel: string;
      signedInUserId?: string;
      sessionToken?: string;
      sessionId?: string;
    }): Promise<
      | { ok: true; sessionToken: string; sessionId: string; user: UserRecord; projectId: string }
      | { ok: false; code: string }
    > {
      const nowIso = new Date().toISOString();
      const uname = input.username.trim().toLowerCase();
      if (!input.signedInUserId && (uname.length < 2 || uname.length > 254)) return { ok: false, code: "invalid_username" };
      if (!input.signedInUserId) {
        const pwCheck = validatePasswordPolicy(input.password, input.username);
        if (!pwCheck.ok) return { ok: false, code: pwCheck.code ?? "invalid_password" };
      }

      const domainAllowed = (email: string | null) => {
        if (!email || !cfg.allowedDomains || cfg.allowedDomains.length === 0) return true;
        const domain = email.split("@")[1]?.toLowerCase() ?? "";
        return cfg.allowedDomains.map((d) => d.toLowerCase()).includes(domain);
      };

      return db.tx(function* (q) {
        const inv = (yield q.get<{
          id: string;
          project_id: string;
          email: string | null;
          role: Role;
          expires_at: string;
          accepted_at: string | null;
          revoked_at: string | null;
        }>(
          "SELECT * FROM invitations WHERE token_hash = ? AND revoked_at IS NULL",
          [hashToken(input.token)]
        )) as
          | {
              id: string;
              project_id: string;
              email: string | null;
              role: Role;
              expires_at: string;
              accepted_at: string | null;
              revoked_at: string | null;
            }
          | undefined;

        if (!inv) return { ok: false as const, code: "invalid_or_used" };
        if (inv.accepted_at) return { ok: false as const, code: "already_used" };
        if (inv.expires_at < nowIso) return { ok: false as const, code: "expired" };
        if (!domainAllowed(inv.email) || !domainAllowed(asEmail(uname))) {
          return { ok: false as const, code: "domain_not_allowed" };
        }

        const addMember = async (user: UserRecord) => {
          const already = await q.get<{ id: string }>(
            "SELECT id FROM members WHERE project_id = ? AND data_json LIKE ?",
            [inv.project_id, `%"userId":"${user.id}"%`]
          );
          if (!already) {
            const memberId = `mem_${randomBytes(10).toString("hex")}`;
            const memberObj = {
              id: memberId,
              projectId: inv.project_id,
              userId: user.id,
              name: input.displayName?.trim().slice(0, 80) || user.username || user.id,
              displayName: input.displayName?.trim().slice(0, 80) || user.username || user.id,
              role: inv.role,
              createdAt: nowIso
            };
            await q.run(
              "INSERT INTO members (id, project_id, data_json) VALUES (?, ?, ?)",
              [memberId, inv.project_id, JSON.stringify(memberObj)]
            );
          }
        };

        if (input.signedInUserId && input.sessionToken && input.sessionId) {
          const signed = (yield q.get<UserRecord>("SELECT * FROM users WHERE id = ?", [input.signedInUserId])) as
            | UserRecord
            | undefined;
          if (!signed || signed.active !== 1) return { ok: false as const, code: "unauthenticated" };
          const signedEmail = (signed.email ?? signed.username ?? "").toLowerCase();
          if (inv.email && signedEmail !== inv.email.toLowerCase() && (signed.username ?? "").toLowerCase() !== inv.email.toLowerCase()) {
            return { ok: false as const, code: "email_mismatch" };
          }
          const claimed = (yield q.run(
            "UPDATE invitations SET accepted_at = ? WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL",
            [nowIso, inv.id]
          )) as { changes: number };
          if (claimed.changes !== 1) return { ok: false as const, code: "already_used" };
          yield addMember(signed);
          return {
            ok: true as const,
            sessionToken: input.sessionToken,
            sessionId: input.sessionId,
            user: signed,
            projectId: inv.project_id
          };
        }

        // Every refusal comes before the claim below: a failed try must never use up the link.
        const existing = (yield q.get<UserRecord>("SELECT * FROM users WHERE username = ? OR email = ?", [uname, uname])) as
          | UserRecord
          | undefined;
        if (existing) return { ok: false as const, code: "username_taken" };
        if (inv.email && asEmail(uname) && uname !== inv.email.toLowerCase()) {
          return { ok: false as const, code: "email_mismatch" };
        }

        const claimed = (yield q.run(
          "UPDATE invitations SET accepted_at = ? WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL",
          [nowIso, inv.id]
        )) as { changes: number };
        if (claimed.changes !== 1) return { ok: false as const, code: "already_used" };

        const userId = `usr_${randomBytes(10).toString("hex")}`;
        const pwHash = hashPasswordScrypt(input.password);
        yield q.run(
          `INSERT INTO users (id, username, email, email_verified, password_hash, role, active, created_at)
           VALUES (?, ?, ?, 0, ?, ?, 1, ?)`,
          [userId, uname, asEmail(uname) ?? inv.email, pwHash, inv.role, nowIso]
        );

        const user = (yield q.get<UserRecord>("SELECT * FROM users WHERE id = ?", [userId])) as UserRecord;
        yield addMember(user);

        const sessionToken = randomBytes(32).toString("base64url");
        const sessionId = randomBytes(16).toString("hex");
        yield q.run(
          `INSERT INTO sessions (id, user_id, token_hash, created_at, last_seen_at, device_label, area_hint, auth_method, aal, recent_auth_at, revoked_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL, 'invitation', 1, ?, NULL)`,
          [sessionId, userId, hashToken(sessionToken), nowIso, nowIso, input.deviceLabel, nowIso]
        );
        return { ok: true as const, sessionToken, sessionId, user, projectId: inv.project_id };
      });
    },

    async sendTestEmail(to: string): Promise<{ ok: boolean; reason?: string }> {
      if (!cfg.mailSender) return { ok: false, reason: "smtp_not_configured" };
      await cfg.mailSender.sendTest(to);
      await db.run(
        `INSERT INTO auth_meta (key, value) VALUES ('smtp_verified_at', ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        [new Date().toISOString()]
      );
      return { ok: true };
    },

    async isSmtpVerified(): Promise<boolean> {
      const row = await db.get<{ value: string }>(
        "SELECT value FROM auth_meta WHERE key = 'smtp_verified_at'"
      );
      return Boolean(row?.value);
    }
  };
}
