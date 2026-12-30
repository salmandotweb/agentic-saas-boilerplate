import {
  AI_GENERATION_STATE,
  AUDIT_EVENT,
  MEMBER_ROLE,
  SERVICE_TOKEN_SCOPE,
  type AiGenerationState,
  type AuditEvent,
  type ServiceTokenScope,
} from "@acme/shared"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@acme/ui/components/table"
import type { ReactNode } from "react"

import { PRICING_PLANS } from "@/features/marketing/plans"
import { ROLE_SUMMARY } from "@/lib/roles"

/**
 * The docs' reference tables, one row per plan or per value of a shared
 * tuple — a role, an AI generation's state, an audit event, a token scope —
 * so a value added in `packages/shared` shows up here. Each words record is
 * keyed by the tuple's type, so the typecheck asks for its sentence.
 */

/** What each state of an AI generation means, in words. */
const AI_GENERATION_STATE_MEANING: Record<AiGenerationState, string> = {
  queued: "Waiting for its turn.",
  running: "The model is writing the text.",
  succeeded: "The text is ready to read.",
  failed: "The model could not finish it.",
}

/** What each audit event records, in words. */
const AUDIT_EVENT_MEANING: Record<AuditEvent, string> = {
  "member.invited": "Someone was invited to the workspace.",
  "member.joined": "Someone joined, at sign-up or from an invitation.",
  "member.role_changed":
    "A member's role changed, including by an ownership transfer.",
  "member.removed": "A member was removed, or left.",
  "project.created": "A project was created.",
  "project.archived": "A project was archived.",
  "project.restored": "An archived project was restored.",
  "project.deleted": "A project was deleted.",
  "workspace.plan_changed": "The workspace moved to another plan.",
  "conversation.created": "A conversation was created.",
  "conversation.deleted": "A conversation was deleted.",
}

/** What each scope lets a service token do, in words. */
const TOKEN_SCOPE_MEANING: Record<ServiceTokenScope, string> = {
  "projects:read": "List the workspace's projects and read any one of them.",
  "projects:write":
    "Create projects and edit their name, slug and description.",
}

function ReferenceTable({
  label,
  headings,
  children,
}: {
  label: string
  headings: readonly [string, string]
  children: ReactNode
}) {
  return (
    <div className="my-6 rounded-md border border-border">
      <Table aria-label={label}>
        <TableHeader>
          <TableRow>
            {headings.map((heading) => (
              <TableHead key={heading}>{heading}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </div>
  )
}

/**
 * Each plan and what it includes, in upgrade order: the pricing page's own
 * lines (`PRICING_PLANS`), which it reads from the shared plan tables.
 */
export function PlanSummary() {
  return (
    <ReferenceTable label="Plans" headings={["Plan", "What it includes"]}>
      {PRICING_PLANS.map((plan) => (
        <TableRow key={plan.id}>
          <TableCell>{plan.name}</TableCell>
          <TableCell wrap>
            {plan.lines
              .filter((line) => line.included)
              .map((line) => line.label)
              .join(" · ")}
          </TableCell>
        </TableRow>
      ))}
    </ReferenceTable>
  )
}

export function AiGenerationStates() {
  return (
    <ReferenceTable
      label="Generation states"
      headings={["State", "What it means"]}
    >
      {AI_GENERATION_STATE.map((state) => (
        <TableRow key={state}>
          <TableCell>
            <code className="type-code">{state}</code>
          </TableCell>
          <TableCell wrap>{AI_GENERATION_STATE_MEANING[state]}</TableCell>
        </TableRow>
      ))}
    </ReferenceTable>
  )
}

/** The roles, most powerful first, in the words the app shows beside them. */
export function MemberRoles() {
  return (
    <ReferenceTable label="Roles" headings={["Role", "What it can do"]}>
      {MEMBER_ROLE.map((role) => (
        <TableRow key={role}>
          <TableCell className="capitalize">{role}</TableCell>
          <TableCell wrap>{ROLE_SUMMARY[role]}</TableCell>
        </TableRow>
      ))}
    </ReferenceTable>
  )
}

export function AuditEvents() {
  return (
    <ReferenceTable label="Audit events" headings={["Event", "Recorded when"]}>
      {AUDIT_EVENT.map((event) => (
        <TableRow key={event}>
          <TableCell>
            <code className="type-code">{event}</code>
          </TableCell>
          <TableCell wrap>{AUDIT_EVENT_MEANING[event]}</TableCell>
        </TableRow>
      ))}
    </ReferenceTable>
  )
}

export function TokenScopes() {
  return (
    <ReferenceTable label="Token scopes" headings={["Scope", "What it allows"]}>
      {SERVICE_TOKEN_SCOPE.map((scope) => (
        <TableRow key={scope}>
          <TableCell>
            <code className="type-code">{scope}</code>
          </TableCell>
          <TableCell wrap>{TOKEN_SCOPE_MEANING[scope]}</TableCell>
        </TableRow>
      ))}
    </ReferenceTable>
  )
}
