import {
  ACTOR_TYPE,
  AI_GENERATION_STATE,
  AUTH_TOKEN_KIND,
  BILLING_INTERVAL,
  BILLING_STATUS,
  MEMBER_ROLE,
  MESSAGE_ROLE,
  MESSAGE_STATE,
  OAUTH_PROVIDER,
} from "@acme/shared/constants/enums"
import { pgEnum } from "drizzle-orm/pg-core"

// One pgEnum per tuple in `@acme/shared/constants/enums`, which is the one
// declaration of each: the web, the API and the database read the same list.
// Adding a value is an `ALTER TYPE … ADD VALUE` migration of its own, so
// values are appended, never reordered or removed.
//
// The tuples and their types are re-exported so repositories and DTOs can
// import them beside the table that stores them.

export {
  ACTOR_TYPE,
  AI_GENERATION_STATE,
  AUTH_TOKEN_KIND,
  BILLING_INTERVAL,
  BILLING_STATUS,
  MEMBER_ROLE,
  MESSAGE_ROLE,
  MESSAGE_STATE,
  OAUTH_PROVIDER,
}
export type {
  ActorType,
  AiGenerationState,
  AuthTokenKind,
  BillingInterval,
  BillingStatus,
  MemberRole,
  MessageRole,
  MessageState,
  OAuthProvider,
} from "@acme/shared/constants/enums"

/** Who may reach a workspace and as what (scope 02). */
export const memberRoleEnum = pgEnum("member_role", MEMBER_ROLE)

/** Who performed an audit event (scope 04). */
export const actorTypeEnum = pgEnum("actor_type", ACTOR_TYPE)

/** Federated sign-in providers (scope 01). */
export const oauthProviderEnum = pgEnum("oauth_provider", OAUTH_PROVIDER)

/** What an emailed single-use token is for (scope 01). */
export const authTokenKindEnum = pgEnum("auth_token_kind", AUTH_TOKEN_KIND)

/** Where an AI generation stands (scope 07). */
export const aiGenerationStateEnum = pgEnum(
  "ai_generation_state",
  AI_GENERATION_STATE
)

/** Who wrote a chat message (scope 11). */
export const messageRoleEnum = pgEnum("message_role", MESSAGE_ROLE)

/** Where a chat message stands (scope 11). */
export const messageStateEnum = pgEnum("message_state", MESSAGE_STATE)

/** Where a Workspace's subscription stands, as the provider reports it (scope 06). */
export const billingStatusEnum = pgEnum("billing_status", BILLING_STATUS)

/** How often a paid plan renews (scope 06). */
export const billingIntervalEnum = pgEnum("billing_interval", BILLING_INTERVAL)
