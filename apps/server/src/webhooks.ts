import { createHmac, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import type { AsyncTxQuery, DbPort } from "./db/port.js";

export type WebhookEvent = "item.final" | "project.done" | "agreement.low" | "item.returned";

export interface WebhookPayload {
  event: WebhookEvent;
  id: string;
  project: string;
  item_id?: string;
  count?: number;
  agreement?: number;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  if (clean === "::1" || clean.startsWith("fe80:") || clean.startsWith("fc") || clean.startsWith("fd")) {
    return true;
  }
  if (clean.startsWith("::ffff:")) {
    return isPrivateOrReservedIp(clean.slice(7));
  }
  const parts = clean.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 127 || a === 10 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  if (a === 192 && (b === 168 || b === 0)) return true;
  if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a !== undefined && a >= 224) return true;
  return false;
}

/**
 * Validates webhook target URL strictly against SSRF:
 * - https only (unless explicitly allowlisted)
 * - resolves DNS and rejects localhost, private IPv4/IPv6, link-local
 */
export async function validateWebhookUrl(
  rawUrl: string,
  adminAllowlist: readonly string[] = []
): Promise<{ ok: true; hostname: string; resolvedIp: string } | { ok: false; reason: string }> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (adminAllowlist.includes(parsed.origin)) {
    return { ok: true, hostname: parsed.hostname, resolvedIp: parsed.hostname };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "https_required" };
  }
  if (parsed.hostname === "localhost" || parsed.hostname.endsWith(".local")) {
    return { ok: false, reason: "localhost_blocked" };
  }

  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((r) => r.address);
  } catch {
    return { ok: false, reason: "host_not_found" };
  }
  // Every address counts: a name may point at a public and a private one at once.
  const resolvedIp = addresses[0];
  if (!resolvedIp || addresses.some(isPrivateOrReservedIp)) {
    return { ok: false, reason: "private_ip_blocked" };
  }
  return { ok: true, hostname: parsed.hostname, resolvedIp };
}

export function signWebhookBody(secret: string, timestampSec: number, bodyJson: string): string {
  const sig = createHmac("sha256", secret)
    .update(`${timestampSec}.${bodyJson}`)
    .digest("hex");
  return `t=${timestampSec},v1=${sig}`;
}

export function* enqueueWebhookTx(
  q: AsyncTxQuery,
  projectId: string,
  event: WebhookEvent,
  data: { item_id?: string; count?: number; agreement?: number }
): Generator<Promise<unknown>, number, unknown> {
  const hooks = (yield q.all<{ id: string; events_json: string }>(
    "SELECT id, events_json FROM webhooks WHERE project_id = ? AND enabled = 1",
    [projectId]
  )) as Array<{ id: string; events_json: string }>;

  let queued = 0;
  const nowIso = new Date().toISOString();
  for (const h of hooks) {
    const events = JSON.parse(h.events_json) as string[];
    if (!events.includes(event)) continue;
    const payload: WebhookPayload = {
      event,
      id: randomUUID(),
      project: projectId,
      ...(data.item_id !== undefined ? { item_id: data.item_id } : {}),
      ...(data.count !== undefined ? { count: data.count } : {}),
      ...(data.agreement !== undefined ? { agreement: data.agreement } : {})
    };
    yield q.run(
      `INSERT INTO webhook_outbox (id, webhook_id, event, payload_json, attempts, next_attempt_at, status, created_at)
       VALUES (?, ?, ?, ?, 0, ?, 'pending', ?)`,
      [payload.id, h.id, event, JSON.stringify(payload), nowIso, nowIso]
    );
    queued += 1;
  }
  return queued;
}

export async function dispatchPendingWebhooks(
  db: DbPort,
  options: {
    fetchImpl?: typeof fetch;
    adminAllowlist?: readonly string[];
  } = {}
): Promise<{ sent: number; failed: number }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const rows = await db.all<{
    id: string;
    webhook_id: string;
    payload_json: string;
    attempts: number;
  }>(
    "SELECT id, webhook_id, payload_json, attempts FROM webhook_outbox WHERE status = 'pending' LIMIT 20"
  );

  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    const hook = await db.get<{ url: string; secret: string }>(
      "SELECT url, secret FROM webhooks WHERE id = ?",
      [row.webhook_id]
    );
    if (!hook) continue;

    const check = await validateWebhookUrl(hook.url, options.adminAllowlist);
    if (!check.ok) {
      await db.run(
        "UPDATE webhook_outbox SET status = 'failed', last_error = ?, attempts = ? WHERE id = ?",
        [check.reason, row.attempts + 1, row.id]
      );
      failed += 1;
      continue;
    }

    const ts = Math.floor(Date.now() / 1000);
    const sig = signWebhookBody(hook.secret, ts, row.payload_json);
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const res = await fetchImpl(hook.url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-sorot-signature": sig
        },
        body: row.payload_json,
        redirect: "manual",
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (res.ok) {
        await db.run("UPDATE webhook_outbox SET status = 'sent', attempts = ? WHERE id = ?", [
          row.attempts + 1,
          row.id
        ]);
        sent += 1;
      } else {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch (err) {
      const nextAttempts = row.attempts + 1;
      const status = nextAttempts >= 5 ? "failed" : "pending";
      await db.run(
        "UPDATE webhook_outbox SET status = ?, attempts = ?, last_error = ? WHERE id = ?",
        [status, nextAttempts, err instanceof Error ? err.message : String(err), row.id]
      );
      failed += 1;
    }
  }
  return { sent, failed };
}
