import { createHash, createHmac, randomUUID } from "node:crypto";
import type { AsyncTxQuery, DbPort } from "./db/port.js";

export type ActivityCategory =
  | "auth"
  | "account"
  | "data"
  | "annotation"
  | "settings"
  | "access";

export type ActivityResult = "ok" | "failed" | "denied";

export interface ActivityInput {
  actorId: string | null;
  actorLabel: string;
  actorRole: "admin" | "organizer" | "annotator" | "reviewer" | "agent" | "system" | null;
  category: ActivityCategory;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  projectId?: string | null;
  result: ActivityResult;
  reason?: string | null;
  sessionId?: string | null;
  deviceLabel?: string | null;
  ip?: string | null;
  areaHint?: string | null;
  requestId?: string | null;
}

export interface ActivityRow {
  id: string;
  at: string;
  actor_id: string | null;
  actor_label: string;
  actor_role: string | null;
  category: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  project_id: string | null;
  result: string;
  reason: string | null;
  session_id: string | null;
  device_label: string | null;
  network_prefix: string | null;
  network_hash: string | null;
  area_hint: string | null;
  request_id: string | null;
  prev_hash: string;
  hash: string;
}

const SECRET_FIELD_PATTERNS = [
  /password/i,
  /\btoken\b/i,
  /\botp\b/i,
  /\bsecret\b/i,
  /magic[_-]?link/i
];

export function sanitizeLogField(value: string | null | undefined, maxLen = 200): string | null {
  if (value === null || value === undefined) return null;
  // Strip CR, LF, and ASCII control characters to prevent log injection
  const cleaned = value.replace(/[\r\n\x00-\x1f\x7f]/g, " ").trim().slice(0, maxLen);
  return cleaned || null;
}

export function truncateIp(ip: string | null | undefined): string | null {
  if (!ip) return null;
  const clean = ip.trim();
  if (clean.includes(":")) {
    // IPv6 /48 prefix
    const parts = clean.split(":").slice(0, 3);
    return `${parts.join(":")}::/48`;
  }
  const octets = clean.split(".");
  if (octets.length === 4) {
    return `${octets[0]}.${octets[1]}.${octets[2]}.0/24`;
  }
  return null;
}

export function hashNetwork(ip: string | null | undefined, hmacKey: string): string | null {
  if (!ip) return null;
  return createHmac("sha256", hmacKey).update(ip.trim()).digest("hex").slice(0, 32);
}

function computeRowHash(prevHash: string, fields: Record<string, string | null>): string {
  const payload = JSON.stringify({ prevHash, ...fields });
  return createHash("sha256").update(payload).digest("hex");
}

function assertNoSecrets(input: ActivityInput): void {
  const combined = `${input.action} ${input.reason ?? ""} ${input.actorLabel}`;
  // Reason strings must never carry raw credentials/tokens
  if (/(?:sorot_[a-zA-Z0-9]{16,}|Bearer\s+\S+|https?:\/\/\S+#token=)/i.test(combined)) {
    throw new Error("Blocked attempt to write secret/token into activity log");
  }
  for (const pat of SECRET_FIELD_PATTERNS) {
    if (input.targetType && pat.test(input.targetType) && input.targetId && input.targetId.length > 24) {
      throw new Error("Blocked potential secret value in activity log targetId");
    }
  }
}

export function* appendActivityTx(
  q: AsyncTxQuery,
  input: ActivityInput,
  hmacKey: string
): Generator<Promise<unknown>, ActivityRow, unknown> {
  assertNoSecrets(input);
  // The chain head is kept in auth_meta; the scan only runs when it is missing (old or moved databases).
  const head = (yield q.get<{ hash: string }>(
    "SELECT value AS hash FROM auth_meta WHERE key = 'activity_head'"
  )) as { hash: string } | undefined;
  const last =
    head ??
    ((yield q.get<{ hash: string }>(
      "SELECT a.hash AS hash FROM activity_events a WHERE NOT EXISTS (SELECT 1 FROM activity_events b WHERE b.prev_hash = a.hash) LIMIT 1"
    )) as { hash: string } | undefined);
  const prevHash = last?.hash ?? "GENESIS";
  const id = randomUUID();
  const at = new Date().toISOString();
  const actorLabel = sanitizeLogField(input.actorLabel, 120) ?? "unknown";
  const reason = sanitizeLogField(input.reason, 300);
  const deviceLabel = sanitizeLogField(input.deviceLabel, 120);
  const networkPrefix = truncateIp(input.ip);
  const networkHash = hashNetwork(input.ip, hmacKey);
  const areaHint = sanitizeLogField(input.areaHint, 80);
  const requestId = sanitizeLogField(input.requestId, 80);

  const hash = computeRowHash(prevHash, {
    id,
    at,
    actorId: input.actorId,
    actorLabel,
    actorRole: input.actorRole,
    category: input.category,
    action: input.action,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    projectId: input.projectId ?? null,
    result: input.result,
    reason
  });

  yield q.run(
    `INSERT INTO activity_events (
      id, at, actor_id, actor_label, actor_role, category, action,
      target_type, target_id, project_id, result, reason, session_id,
      device_label, network_prefix, network_hash, area_hint, request_id,
      prev_hash, hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      at,
      input.actorId,
      actorLabel,
      input.actorRole,
      input.category,
      input.action,
      input.targetType ?? null,
      input.targetId ?? null,
      input.projectId ?? null,
      input.result,
      reason,
      input.sessionId ?? null,
      deviceLabel,
      networkPrefix,
      networkHash,
      areaHint,
      requestId,
      prevHash,
      hash
    ]
  );
  yield q.run(
    "INSERT INTO auth_meta (key, value) VALUES ('activity_head', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    [hash]
  );

  return {
    id,
    at,
    actor_id: input.actorId,
    actor_label: actorLabel,
    actor_role: input.actorRole,
    category: input.category,
    action: input.action,
    target_type: input.targetType ?? null,
    target_id: input.targetId ?? null,
    project_id: input.projectId ?? null,
    result: input.result,
    reason,
    session_id: input.sessionId ?? null,
    device_label: deviceLabel,
    network_prefix: networkPrefix,
    network_hash: networkHash,
    area_hint: areaHint,
    request_id: requestId,
    prev_hash: prevHash,
    hash
  };
}

export async function recordActivity(
  db: DbPort,
  input: ActivityInput,
  hmacKey: string
): Promise<ActivityRow> {
  return db.tx(function* (q) {
    return yield* appendActivityTx(q, input, hmacKey);
  });
}

export async function verifyLogChain(db: DbPort): Promise<{
  ok: boolean;
  checked: number;
  brokenAtId: string | null;
}> {
  const rows = await db.all<ActivityRow>("SELECT * FROM activity_events ORDER BY at ASC, id ASC");
  // When rows share exact timestamps, verify linkage by prev_hash map order
  if (rows.length === 0) return { ok: true, checked: 0, brokenAtId: null };

  const byPrev = new Map<string, ActivityRow>();
  for (const r of rows) {
    byPrev.set(r.prev_hash, r);
  }

  let cursor = byPrev.get("GENESIS");
  let checked = 0;
  const visited = new Set<string>();
  while (cursor && !visited.has(cursor.id)) {
    visited.add(cursor.id);
    const expected = computeRowHash(cursor.prev_hash, {
      id: cursor.id,
      at: cursor.at,
      actorId: cursor.actor_id,
      actorLabel: cursor.actor_label,
      actorRole: cursor.actor_role,
      category: cursor.category,
      action: cursor.action,
      targetType: cursor.target_type,
      targetId: cursor.target_id,
      projectId: cursor.project_id,
      result: cursor.result,
      reason: cursor.reason
    });
    if (expected !== cursor.hash) {
      return { ok: false, checked, brokenAtId: cursor.id };
    }
    checked += 1;
    cursor = byPrev.get(cursor.hash);
  }

  if (checked !== rows.length) {
    const missing = rows.find((r) => !visited.has(r.id));
    return { ok: false, checked, brokenAtId: missing?.id ?? null };
  }
  return { ok: true, checked, brokenAtId: null };
}

export interface ActivityAlert {
  kind: "repeated_failures" | "new_area" | "new_admin" | "large_export";
  message: string;
  actorId: string | null;
  at: string;
}

export function detectAlerts(rows: readonly ActivityRow[]): ActivityAlert[] {
  const alerts: ActivityAlert[] = [];
  const failsByActor = new Map<string, string[]>();
  const seenAreas = new Map<string, Set<string>>();

  for (const r of rows) {
    if (r.category === "auth" && r.result === "failed") {
      const k = r.actor_id ?? r.actor_label;
      const list = failsByActor.get(k) ?? [];
      list.push(r.at);
      const tenMinAgo = new Date(r.at).getTime() - 10 * 60 * 1000;
      const recent = list.filter((ts) => new Date(ts).getTime() >= tenMinAgo);
      failsByActor.set(k, recent);
      if (recent.length === 5) {
        alerts.push({
          kind: "repeated_failures",
          message: "5 failed sign-in attempts within 10 minutes",
          actorId: r.actor_id,
          at: r.at
        });
      }
    }
    if (r.actor_id && r.area_hint) {
      const areas = seenAreas.get(r.actor_id) ?? new Set<string>();
      if (areas.size > 0 && !areas.has(r.area_hint)) {
        alerts.push({
          kind: "new_area",
          message: `Sign-in from new area: ${r.area_hint}`,
          actorId: r.actor_id,
          at: r.at
        });
      }
      areas.add(r.area_hint);
      seenAreas.set(r.actor_id, areas);
    }
    if (r.action === "role.change" && r.reason?.includes("-> admin")) {
      alerts.push({
        kind: "new_admin",
        message: "New admin role granted",
        actorId: r.actor_id,
        at: r.at
      });
    }
  }
  return alerts;
}
