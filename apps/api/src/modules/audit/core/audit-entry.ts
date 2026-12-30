import {
  type ActorType,
  AUDIT_EVENT,
  type AuditEvent,
} from "@acme/shared/constants/enums"

/**
 * One audit event as a caller hands it to `AuditService.record`: a row of
 * `audit_events` less its id and its time, which the database gives it.
 */
export interface AuditEntryInput {
  workspaceId: string
  event: AuditEvent
  actorType: ActorType
  /** The User or the service token; null only for the `system`. No foreign key. */
  actorId: string | null
  /**
   * Ids and non-personal descriptors — `user_id`, `role`, `from_role` and
   * `to_role`, a Project's `name` — never a secret and never personal data
   * such as an email address, which the log would keep after its owner asked
   * to be forgotten.
   */
  payload?: Record<string, unknown>
}

/**
 * `AuditService.record` refused an entry. It is a defect in the caller, not
 * a request the user can fix, so it surfaces as a `500` and rolls back the
 * transaction the caller opened — the change it would have recorded included.
 */
export class AuditRefusedError extends Error {
  override readonly name = "AuditRefusedError"
}

/** A whole value that is an address; text that mentions one is not. */
const EMAIL_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * The payload keys that hold text a person wrote, which the address check
 * does not read: a Project may well be called `checkout@2.0`, and refusing
 * its audit row would leave it impossible to archive or delete.
 */
function freeTextKeys(event: AuditEvent): readonly string[] {
  return event.startsWith("project.") ? ["name"] : []
}

function holdsEmailAddress(value: unknown): boolean {
  if (typeof value === "string") return EMAIL_ADDRESS.test(value.trim())
  if (Array.isArray(value)) return value.some(holdsEmailAddress)
  if (value !== null && typeof value === "object") {
    return Object.values(value).some(holdsEmailAddress)
  }
  return false
}

/**
 * Why `entry` may not be written, or null when it may. Pure, so the rules
 * the writer holds are a table in `audit-entry.spec.ts`:
 *
 * - the event is one of `AUDIT_EVENT`, whatever a cast said;
 * - a `user` or a `service_token` names itself, and the `system` names nobody;
 * - no payload value is an email address, text a person wrote aside
 *   (`freeTextKeys`): the payload carries ids, which is what lets an account
 *   be erased without editing the log.
 */
export function auditEntryProblem(entry: AuditEntryInput): string | null {
  if (!(AUDIT_EVENT as readonly string[]).includes(entry.event)) {
    return `"${entry.event}" is not an audit event (AUDIT_EVENT).`
  }
  if (entry.actorType === "system" && entry.actorId !== null) {
    return "A system entry names no actor."
  }
  if (entry.actorType !== "system" && !entry.actorId) {
    return `A ${entry.actorType} entry names its actor.`
  }
  const freeText = freeTextKeys(entry.event)
  const described = Object.entries(entry.payload ?? {})
    .filter(([key]) => !freeText.includes(key))
    .map(([, value]) => value)
  if (holdsEmailAddress(described)) {
    return "An audit payload carries ids, never an email address (ADR-009)."
  }
  return null
}
