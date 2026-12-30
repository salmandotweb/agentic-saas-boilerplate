import type { AuditEventEntry, Member } from "@acme/shared"
import type { AuditEvent } from "@acme/shared/constants/enums"

import { humanizeState } from "@/components/formatters"

/** How the filter and the table name each event. */
export const AUDIT_EVENT_LABEL: Readonly<Record<AuditEvent, string>> = {
  "member.invited": "Member invited",
  "member.joined": "Member joined",
  "member.role_changed": "Role changed",
  "member.removed": "Member removed",
  "project.created": "Project created",
  "project.archived": "Project archived",
  "project.restored": "Project restored",
  "project.deleted": "Project deleted",
  "workspace.plan_changed": "Plan changed",
  "conversation.created": "Conversation created",
  "conversation.deleted": "Conversation deleted",
}

/** A payload member as text, or null when it is missing or not a string. */
function text(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key]
  return typeof value === "string" && value !== "" ? value : null
}

/** A role or a plan from the payload, as the page names it elsewhere. */
function named(payload: Record<string, unknown>, key: string): string | null {
  const value = text(payload, key)
  return value ? humanizeState(value) : null
}

/**
 * What an audit event says happened, as a sentence whose subject is its
 * actor, shown beside the actor's name (scope 04): "Changed Grace Hopper's
 * role from Member to Admin". A Member the payload names is found among the
 * Workspace's current Members; one who has left is "a former member". The
 * payload never carries an address (ADR-009), so an invitation names only
 * the role it offers. Pure, so every event's sentence is tested.
 */
export function describeAuditEvent(
  entry: Pick<AuditEventEntry, "event" | "payload" | "actor">,
  members: readonly Pick<Member, "user_id" | "name">[]
): string {
  const { event, payload, actor } = entry
  const subjectId = text(payload, "user_id")
  const self = subjectId !== null && subjectId === actor.id
  const subject =
    members.find((member) => member.user_id === subjectId)?.name ??
    "a former member"
  const project = text(payload, "name") ?? "a project"
  const role = named(payload, "role")
  const as = role ? ` as ${role}` : ""
  const from = named(
    payload,
    event === "workspace.plan_changed" ? "from_plan" : "from_role"
  )
  const to = named(
    payload,
    event === "workspace.plan_changed" ? "to_plan" : "to_role"
  )
  const change = from && to ? ` from ${from} to ${to}` : ""

  switch (event) {
    case "member.invited":
      return `Invited someone${as}`
    case "member.joined":
      return self ? `Joined${as || " the workspace"}` : `Added ${subject}${as}`
    case "member.role_changed":
      return `Changed ${self ? "their own" : `${subject}'s`} role${change}`
    case "member.removed":
      return self ? "Left the workspace" : `Removed ${subject}`
    case "project.created":
      return `Created ${project}`
    case "project.archived":
      return `Archived ${project}`
    case "project.restored":
      return `Restored ${project}`
    case "project.deleted":
      return `Deleted ${project}`
    case "workspace.plan_changed":
      return `Changed the plan${change}`
    case "conversation.created":
      return "Created a conversation"
    case "conversation.deleted":
      return "Deleted a conversation"
  }
}
