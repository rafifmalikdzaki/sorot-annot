import { can, type Actor, type PolicyAction, type PolicyResource } from "@sorot/core";
import type { DbPort } from "./db/port.js";
import { recordActivity } from "./audit.js";

export interface NeedResult {
  allowed: boolean;
  status: 200 | 403 | 404;
  reason?: string;
}

/**
 * Single policy enforcement entry point for every API endpoint.
 * Outsiders receive 404; project members lacking permission receive 403.
 * Both denials are recorded in activity_events.
 */
export async function need(
  db: DbPort,
  hmacKey: string,
  actor: Actor,
  action: PolicyAction,
  resource: PolicyResource,
  meta?: { sessionId?: string | null; ip?: string | null; requestId?: string | null }
): Promise<NeedResult> {
  const decision = can(actor, action, resource);
  if (decision.allowed) {
    return { allowed: true, status: 200 };
  }
  const status: 403 | 404 = decision.reason === "not_project_member" ? 404 : 403;
  await recordActivity(
    db,
    {
      actorId: actor.id,
      actorLabel: actor.id,
      actorRole: actor.role,
      category: "access",
      action,
      projectId: "projectId" in resource ? resource.projectId : null,
      result: "denied",
      reason: decision.reason ?? "denied",
      sessionId: meta?.sessionId ?? null,
      ip: meta?.ip ?? null,
      requestId: meta?.requestId ?? null
    },
    hmacKey
  );
  return { allowed: false, status, ...(decision.reason ? { reason: decision.reason } : {}) };
}
