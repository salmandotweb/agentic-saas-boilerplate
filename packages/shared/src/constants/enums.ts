/**
 * Const arrays that become Postgres enums (`pgEnum` in the API schema) or
 * that a column or wire field stores, and the union types both apps share.
 * This file is their one declaration: the API's `database/schema/enums.ts`
 * builds its `pgEnum`s from these tuples rather than spelling them again.
 * Adding a value to a tuple behind a `pgEnum` needs an
 * `ALTER TYPE … ADD VALUE` migration of its own; values are appended, never
 * reordered or removed.
 *
 * Every tuple here is bound to something at runtime — a Postgres type, a
 * column, a wire field. A state read back out of timestamps is not an enum:
 * it is derived in `derived-state.ts`.
 */

/** Colour scheme preference, read by `next-themes` on the web. */
export const THEME = ["system", "light", "dark"] as const
export type Theme = (typeof THEME)[number]

/**
 * Workspace plan. Limits and features per plan live in `plans.ts`;
 * `workspaces.plan` is `text`, so adding a plan needs no migration. `free`
 * is where every Workspace starts, `pro` is what checkout sells, and
 * `enterprise` is set by hand for a contract (architecture 11).
 */
export const PLAN = ["free", "pro", "enterprise"] as const
export type Plan = (typeof PLAN)[number]

/**
 * Workspace membership role, ordered from most to least powerful. A route's
 * `@Roles()` is a floor compared in this order (architecture 02): `owner`
 * holds billing and deletion, `admin` manages people and settings, `member`
 * does the work, `viewer` reads.
 */
export const MEMBER_ROLE = ["owner", "admin", "member", "viewer"] as const
export type MemberRole = (typeof MEMBER_ROLE)[number]

/** Federated sign-in providers; the web labels one button per value. */
export const OAUTH_PROVIDER = ["github", "google"] as const
export type OAuthProvider = (typeof OAUTH_PROVIDER)[number]

/** What an emailed single-use token in `auth_tokens` is for. */
export const AUTH_TOKEN_KIND = ["verify_email", "password_reset"] as const
export type AuthTokenKind = (typeof AUTH_TOKEN_KIND)[number]

/**
 * Who did a thing: a signed-in `user`, a Workspace `service_token` (a
 * machine credential, never a person), or the `system` itself — a job, a
 * webhook. Every audit event carries one.
 */
export const ACTOR_TYPE = ["user", "service_token", "system"] as const
export type ActorType = (typeof ACTOR_TYPE)[number]

/**
 * The audit log's closed verb set: dotted event names, stored in
 * `audit_events.event`, a `text` column, so a verb a later release adds needs
 * no `ALTER TYPE`. Add one here in the change that first writes it.
 */
export const AUDIT_EVENT = [
  "member.invited",
  "member.joined",
  "member.role_changed",
  "member.removed",
  "project.created",
  "project.archived",
  "project.restored",
  "project.deleted",
  "workspace.plan_changed",
  "conversation.created",
  "conversation.deleted",
] as const
export type AuditEvent = (typeof AUDIT_EVENT)[number]

/**
 * Model vendors the AI layer reaches (architecture 10). A binding is provider
 * plus model id, stored and sent as one `provider:model` string;
 * `parseModelBinding` and `formatModelBinding` in `models.ts` are the only
 * readers and writers of that format.
 */
export const MODEL_PROVIDER = ["anthropic", "openai"] as const
export type ModelProvider = (typeof MODEL_PROVIDER)[number]

/**
 * Where an AI generation stands (scope 07): the `ai_generation_state`
 * Postgres type. `queued` until the worker claims it, `running` while the
 * provider streams, then `succeeded` or `failed`, never to move again.
 */
export const AI_GENERATION_STATE = [
  "queued",
  "running",
  "succeeded",
  "failed",
] as const
export type AiGenerationState = (typeof AI_GENERATION_STATE)[number]

/**
 * Who wrote a chat message (scope 11): the `message_role` Postgres type. A
 * Member's message is `user`; the model's reply to it is `assistant`.
 */
export const MESSAGE_ROLE = ["user", "assistant"] as const
export type MessageRole = (typeof MESSAGE_ROLE)[number]

/**
 * Where a chat message stands (scope 11): the `message_state` Postgres type.
 * A `user` message is written `completed`. A reply is `queued` until the
 * worker claims it, `streaming` while the model writes it, then `completed`,
 * `failed` or `cancelled`, never to move again.
 */
export const MESSAGE_STATE = [
  "queued",
  "streaming",
  "completed",
  "failed",
  "cancelled",
] as const
export type MessageState = (typeof MESSAGE_STATE)[number]

/** The states a reply is still being written in: at most one per conversation. */
export const MESSAGE_IN_FLIGHT_STATES = [
  "queued",
  "streaming",
] as const satisfies readonly MessageState[]

/** How a tool call inside a reply went (scope 11); kept in the reply's parts. */
export const TOOL_CALL_STATE = ["running", "succeeded", "failed"] as const
export type ToolCallState = (typeof TOOL_CALL_STATE)[number]

/**
 * The events of a reply's stream (ADR-014), as server-sent event names. All
 * but `done` are also the kinds of a `message_chunks` row; `done` is the
 * stream's last event and is never stored.
 */
export const CHAT_STREAM_EVENT = [
  "text",
  "tool_call",
  "tool_result",
  "reset",
  "done",
] as const
export type ChatStreamEvent = (typeof CHAT_STREAM_EVENT)[number]

/**
 * Where a Workspace's subscription stands (scope 06): the billing provider's
 * subscription states as its last webhook reported them, or `none` before
 * the first. Only a webhook writes it (ADR-011): a checkout that returns to
 * the app changes nothing until the provider says so.
 */
export const BILLING_STATUS = [
  "none",
  "pending",
  "active",
  "on_hold",
  "cancelled",
  "failed",
  "expired",
] as const
export type BillingStatus = (typeof BILLING_STATUS)[number]

/** How often a paid plan renews. */
export const BILLING_INTERVAL = ["month", "year"] as const
export type BillingInterval = (typeof BILLING_INTERVAL)[number]
