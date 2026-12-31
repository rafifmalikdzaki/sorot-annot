import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import type { Context, Hono } from "hono";
import type { DbPort } from "./db/port.js";

interface Guard {
  userId: string;
  sessionId: string;
}

function b64url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf).toString("base64url");
}

function fromB64url(value: string): Buffer {
  return Buffer.from(value, "base64url");
}

/** Optional passkeys as a second step. Campus SSO stays out. */
export function registerPasskeyRoutes(
  app: Hono,
  db: DbPort,
  signedIn: (c: Context) => Promise<Guard | null>,
  publicUrl: string
): void {
  const rpId = new URL(publicUrl).hostname;
  const origin = new URL(publicUrl).origin;

  app.post("/api/auth/passkey/register-options", async (c) => {
    const who = await signedIn(c);
    if (!who) return c.json({ error: "unauthenticated" }, 401);
    const challenge = b64url(randomBytes(32));
    const id = randomBytes(8).toString("hex");
    await db.run("INSERT INTO passkey_challenges (id, user_id, challenge, expires_at) VALUES (?, ?, ?, ?)", [
      id,
      who.userId,
      challenge,
      new Date(Date.now() + 5 * 60_000).toISOString()
    ]);
    return c.json({
      challengeId: id,
      publicKey: {
        challenge,
        rp: { id: rpId, name: "Sorot" },
        user: { id: b64url(Buffer.from(who.userId)), name: who.userId, displayName: who.userId },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        timeout: 60_000,
        authenticatorSelection: { userVerification: "preferred", residentKey: "preferred" }
      }
    });
  });

  app.post("/api/auth/passkey/register", async (c) => {
    const who = await signedIn(c);
    if (!who) return c.json({ error: "unauthenticated" }, 401);
    const body = (await c.req.json()) as { challengeId?: string; credentialId?: string; publicKey?: string; clientDataJSON?: string };
    if (!body.challengeId || !body.credentialId || !body.publicKey || !body.clientDataJSON) return c.json({ error: "invalid_request" }, 400);
    const row = await db.get<{ challenge: string; user_id: string; expires_at: string }>(
      "SELECT challenge, user_id, expires_at FROM passkey_challenges WHERE id = ?",
      [body.challengeId]
    );
    if (!row || row.user_id !== who.userId || row.expires_at < new Date().toISOString()) return c.json({ error: "invalid_challenge" }, 400);
    const client = JSON.parse(fromB64url(body.clientDataJSON).toString("utf8")) as { type?: string; challenge?: string; origin?: string };
    if (client.type !== "webauthn.create" || client.challenge !== row.challenge || client.origin !== origin) {
      return c.json({ error: "invalid_challenge" }, 400);
    }
    await db.run("INSERT INTO passkeys (id, user_id, public_key, created_at) VALUES (?, ?, ?, ?)", [
      body.credentialId,
      who.userId,
      body.publicKey,
      new Date().toISOString()
    ]);
    await db.run("DELETE FROM passkey_challenges WHERE id = ?", [body.challengeId]);
    return c.json({ ok: true });
  });

  app.post("/api/auth/passkey/login-options", async (c) => {
    const who = await signedIn(c);
    if (!who) return c.json({ error: "unauthenticated" }, 401);
    const keys = await db.all<{ id: string }>("SELECT id FROM passkeys WHERE user_id = ?", [who.userId]);
    const challenge = b64url(randomBytes(32));
    const id = randomBytes(8).toString("hex");
    await db.run("INSERT INTO passkey_challenges (id, user_id, challenge, expires_at) VALUES (?, ?, ?, ?)", [
      id,
      who.userId,
      challenge,
      new Date(Date.now() + 5 * 60_000).toISOString()
    ]);
    return c.json({
      challengeId: id,
      publicKey: {
        challenge,
        rpId,
        timeout: 60_000,
        userVerification: "preferred",
        allowCredentials: keys.map((key) => ({ type: "public-key", id: key.id }))
      }
    });
  });

  app.post("/api/auth/passkey/login", async (c) => {
    const who = await signedIn(c);
    if (!who) return c.json({ error: "unauthenticated" }, 401);
    const body = (await c.req.json()) as {
      challengeId?: string;
      credentialId?: string;
      clientDataJSON?: string;
      authenticatorData?: string;
      signature?: string;
    };
    if (!body.challengeId || !body.credentialId || !body.clientDataJSON || !body.authenticatorData || !body.signature) {
      return c.json({ error: "invalid_request" }, 400);
    }
    const challenge = await db.get<{ challenge: string; user_id: string; expires_at: string }>(
      "SELECT challenge, user_id, expires_at FROM passkey_challenges WHERE id = ?",
      [body.challengeId]
    );
    const key = await db.get<{ public_key: string; user_id: string }>("SELECT public_key, user_id FROM passkeys WHERE id = ?", [body.credentialId]);
    if (!challenge || !key || challenge.user_id !== who.userId || key.user_id !== who.userId) return c.json({ error: "invalid_challenge" }, 400);
    const clientRaw = fromB64url(body.clientDataJSON);
    const client = JSON.parse(clientRaw.toString("utf8")) as { type?: string; challenge?: string; origin?: string };
    if (client.type !== "webauthn.get" || client.challenge !== challenge.challenge || client.origin !== origin) {
      return c.json({ error: "invalid_challenge" }, 400);
    }
    const signed = Buffer.concat([fromB64url(body.authenticatorData), createHash("sha256").update(clientRaw).digest()]);
    const ok = verify("sha256", signed, createPublicKey({ key: fromB64url(key.public_key), format: "der", type: "spki" }), fromB64url(body.signature));
    if (!ok) return c.json({ error: "invalid_passkey" }, 401);
    await db.run("UPDATE sessions SET aal = 2, recent_auth_at = ? WHERE id = ?", [new Date().toISOString(), who.sessionId]);
    await db.run("DELETE FROM passkey_challenges WHERE id = ?", [body.challengeId]);
    return c.json({ ok: true });
  });
}

export async function userHasPasskey(db: DbPort, userId: string): Promise<boolean> {
  const row = await db.get<{ n: number }>("SELECT COUNT(*) AS n FROM passkeys WHERE user_id = ?", [userId]);
  return Number(row?.n ?? 0) > 0;
}
