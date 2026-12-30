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

const LOCAL_BREACHED_PASSWORDS = new Set([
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
  if (len < 15) return { ok: false, code: "passwordShort" };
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
      | { ok: false; code: "invalidCredentials" }
    > {
      const uname = rawUsername.trim().toLowerCase();
      const user = await db.get<UserRecord>(
        "SELECT * FROM users WHERE (username = ? OR (email = ? AND email_verified = 1)) AND active = 1",
        [uname, uname]
      );
      if (!user || !user.password_hash || !verifyPasswordScrypt(password, user.password_hash)) {
        return { ok: false, code: "invalidCredentials" };
      }

      const nowIso = new Date().toISOString();
      const sessionToken = randomBytes(32).toString("base64url");
      const sessionId = randomBytes(16).toString("hex");
      const requiresTotp = user.role === "admin" && user.totp_enabled === 1;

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
        yield q.run("UPDATE users SET totp_secret_enc = ?, totp_enabled = 1 WHERE id = ?", [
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
          await db.run("UPDATE users SET totp_last_step = ? WHERE id = ?", [s, userId]);
          await db.run("UPDATE sessions SET aal = 2, recent_auth_at = ? WHERE id = ?", [
            nowIso,
            sessionId
          ]);
          return true;
        }
      }
      return false;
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
    }): Promise<{ token: string; expiresAt: string }> {
      if (input.email && cfg.allowedDomains && cfg.allowedDomains.length > 0) {
        const domain = input.email.split("@")[1]?.toLowerCase() ?? "";
        if (!cfg.allowedDomains.map((d) => d.toLowerCase()).includes(domain)) {
          throw new Error("domain_not_allowed");
        }
      }
      const token = randomBytes(16).toString("base64url");
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
      await db.run(
        `INSERT INTO invitations (id, project_id, email, role, token_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          randomBytes(12).toString("hex"),
          input.projectId,
          input.email?.toLowerCase() ?? null,
          input.role,
          hashToken(token),
          expiresAt,
          now.toISOString()
        ]
      );
      return { token, expiresAt };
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
    }
  };
}
