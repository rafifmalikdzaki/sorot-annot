import type { Role } from "./domain.js";

export type ActorRole = Role | "agent";

export interface Actor {
  id: string;
  role: ActorRole;
  projectIds: readonly string[];
}

export type PolicyAction =
  | "project.create"
  | "project.manage"
  | "project.export"
  | "project.audit"
  | "label.manage_lab_defaults"
  | "label.manage_project"
  | "guideline.manage"
  | "schema.manage"
  | "tag.manage"
  | "tag.fill_annotator"
  | "item.upload"
  | "item.assign"
  | "item.delete"
  | "annotation.submit"
  | "annotation.read_own"
  | "annotation.read_others"
  | "comment.read_others"
  | "comment.create"
  | "decision.create"
  | "report.read_summary"
  | "report.read_full"
  | "agent.token_manage"
  | "agent.suggest"
  | "agent.flag"
  | "activity.read"
  | "activity.update"
  | "activity.delete"
  | "user.manage";

export type PolicyResource =
  | { kind: "workspace" }
  | { kind: "project"; projectId: string }
  | {
      kind: "item";
      projectId: string;
      annotatorIds?: readonly string[];
      blindMode?: boolean;
      actorSubmitted?: boolean;
    }
  | { kind: "activity"; projectId: string | null; ownerId: string | null };

export interface PolicyDecision {
  allowed: boolean;
  reason?: string;
}

function allow(): PolicyDecision {
  return { allowed: true };
}

function deny(reason: string): PolicyDecision {
  return { allowed: false, reason };
}

function isProjectMember(actor: Actor, projectId: string | null): boolean {
  if (actor.role === "admin") return true;
  if (!projectId) return false;
  return actor.projectIds.includes(projectId);
}

export function can(
  actor: Actor,
  action: PolicyAction,
  resource: PolicyResource
): PolicyDecision {
  // Activity logs are strictly append-only; no role can ever update or delete them
  if (action === "activity.update" || action === "activity.delete") {
    return deny("activity_log_immutable");
  }

  // Activity log read scoping
  if (action === "activity.read") {
    if (resource.kind !== "activity") return deny("invalid_resource");
    if (actor.role === "admin") return allow();
    if (actor.role === "organizer") {
      return isProjectMember(actor, resource.projectId)
        ? allow()
        : deny("not_project_member");
    }
    if (actor.role === "agent") return deny("agent_forbidden");
    return resource.ownerId === actor.id ? allow() : deny("own_activity_only");
  }

  // Agent restrictions: suggest & flag only, never read human labels, submit, approve, delete, export
  if (actor.role === "agent") {
    if (resource.kind === "item" && isProjectMember(actor, resource.projectId)) {
      if (action === "agent.suggest" || action === "agent.flag") {
        return allow();
      }
    }
    return deny("agent_restricted");
  }

  // Admin-only workspace actions
  if (
    action === "user.manage" ||
    action === "agent.token_manage" ||
    action === "label.manage_lab_defaults"
  ) {
    return actor.role === "admin" ? allow() : deny("admin_only");
  }

  // Project membership check for project/item scoped resources
  if (resource.kind === "project" || resource.kind === "item") {
    if (!isProjectMember(actor, resource.projectId)) {
      return deny("not_project_member");
    }
  }

  // Self-review prohibition applies to ALL roles (including admin/organizer acting as reviewer)
  if (action === "decision.create") {
    if (resource.kind !== "item") return deny("invalid_resource");
    if (actor.role === "annotator") return deny("annotator_cannot_decide");
    if (resource.annotatorIds?.includes(actor.id)) {
      return deny("cannot_review_own_item");
    }
    return allow();
  }

  // Blind mode enforcement for annotators
  if (action === "annotation.read_others") {
    if (resource.kind !== "item") return deny("invalid_resource");
    if (actor.role === "admin" || actor.role === "organizer" || actor.role === "reviewer") {
      return allow();
    }
    // In blind mode, other annotators' labels remain hidden even after submit
    if (resource.blindMode !== false) {
      return deny("blind_mode_labels_hidden");
    }
    return resource.actorSubmitted ? allow() : deny("submit_required_first");
  }

  if (action === "comment.read_others") {
    if (resource.kind !== "item") return deny("invalid_resource");
    if (actor.role === "admin" || actor.role === "organizer" || actor.role === "reviewer") {
      return allow();
    }
    if (resource.blindMode !== false && !resource.actorSubmitted) {
      return deny("blind_mode_comments_hidden_before_submit");
    }
    return allow();
  }

  // Export permission: admin and organizer only (reviewer explicitly cannot export)
  if (action === "project.export") {
    return actor.role === "admin" || actor.role === "organizer"
      ? allow()
      : deny("export_forbidden");
  }

  // Organizer + admin project management actions
  if (
    action === "project.create" ||
    action === "project.manage" ||
    action === "project.audit" ||
    action === "label.manage_project" ||
    action === "guideline.manage" ||
    action === "schema.manage" ||
    action === "tag.manage" ||
    action === "item.upload" ||
    action === "item.assign" ||
    action === "item.delete" ||
    action === "report.read_full"
  ) {
    return actor.role === "admin" || actor.role === "organizer"
      ? allow()
      : deny("organizer_or_admin_required");
  }

  if (action === "report.read_summary") {
    return actor.role === "admin" ||
      actor.role === "organizer" ||
      actor.role === "reviewer"
      ? allow()
      : deny("report_forbidden");
  }

  if (
    action === "annotation.submit" ||
    action === "annotation.read_own" ||
    action === "comment.create" ||
    action === "tag.fill_annotator"
  ) {
    return allow();
  }

  return deny("unknown_action");
}
