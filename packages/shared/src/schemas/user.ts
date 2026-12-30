import { z } from "zod"

import { MEMBER_ROLE, PLAN, THEME } from "../constants/enums.js"
import { FEATURES, type PlanLimits } from "../constants/plans.js"
import { ID_PREFIXES } from "../types/ids.js"
import {
  emailSchema,
  idSchema,
  nameSchema,
  slugSchema,
  timeZoneSchema,
  timestampSchema,
  urlSchema,
} from "./common.js"

/**
 * The account's own routes under `/auth` (scope 01): the bodies of sign-up
 * and sign-in, the session envelope of `GET /auth/me`, the preferences it
 * carries, and the bodies of the verification and reset routes. Ids are
 * prefixed wire ids (ADR-004), `usr_` and `ws_`.
 */

/**
 * A password as a form posts it. Its rules (length, the breach blocklist, not
 * containing the address) are the API's `auth/core/password.ts`, which answers
 * with a sentence for the field, so this only refuses an empty one.
 */
const passwordFieldSchema = z
  .string()
  .min(1, "Enter a password.")
  .max(1_024, "That password is too long.")

/**
 * `POST /auth/register` — public. Creates the User and their first
 * Workspace in one transaction and signs the browser in.
 */
export const registerSchema = z.strictObject({
  email: emailSchema,
  password: passwordFieldSchema,
  name: nameSchema,
})
export type Register = z.infer<typeof registerSchema>

/**
 * `POST /auth/login` — public. A missing account and a wrong password are the
 * same `401`, so this refuses only what could never sign anyone in.
 */
export const loginSchema = z.strictObject({
  email: emailSchema,
  password: passwordFieldSchema,
})
export type Login = z.infer<typeof loginSchema>

/**
 * An emailed single-use token, as the `/verify` and `/reset` pages post it.
 * Deliberately loose: a link an email client mangled should read as "this
 * link does not work" (`404`), not as a form error the reader cannot fix.
 */
const authTokenSchema = z
  .string()
  .trim()
  .min(1, "This link is missing its token.")
  .max(512, "This link's token is too long.")

/** `POST /auth/verify` — public; the token is the proof. */
export const verifyEmailSchema = z.strictObject({
  token: authTokenSchema,
})
export type VerifyEmail = z.infer<typeof verifyEmailSchema>

/** `POST /auth/reset` — public; answered `202` whether or not the address exists. */
export const requestPasswordResetSchema = z.strictObject({
  email: emailSchema,
})
export type RequestPasswordReset = z.infer<typeof requestPasswordResetSchema>

/**
 * `POST /auth/reset/confirm` — public. The password's rules are applied by the
 * API after the token is found, as on sign-up.
 */
export const confirmPasswordResetSchema = z.strictObject({
  token: authTokenSchema,
  password: z.string().min(1, "Enter a new password.").max(1_024),
})
export type ConfirmPasswordReset = z.infer<typeof confirmPasswordResetSchema>

/** The account, as `GET /auth/me` returns it. */
export const userSchema = z.strictObject({
  id: idSchema(ID_PREFIXES.user),
  /**
   * The address sign-up stored. Sign-up validates it with `emailSchema`; the
   * envelope reads it more loosely, so an address an earlier release accepted
   * still reads rather than failing the whole session.
   */
  email: z.string().min(3).max(320),
  name: nameSchema,
  avatar_url: urlSchema.nullable(),
  /** Null until the emailed link is used; the shell's notice reads it. */
  email_verified_at: timestampSchema.nullable(),
  created_at: timestampSchema,
})
export type User = z.infer<typeof userSchema>

/**
 * What sign-up, sign-in and a confirmed reset return beside the cookie: the
 * account and when the session stops being accepted, a window that slides
 * while it is used.
 */
export const authSessionSchema = z.strictObject({
  user: userSchema,
  expires_at: timestampSchema,
})
export type AuthSession = z.infer<typeof authSessionSchema>

/**
 * `PATCH /auth/me` — session. The account's own fields: its name, its avatar
 * (an `https` image address, or null to clear it), and a new password, which
 * the API takes only with the right `current_password` and which then ends
 * every other session (scope 01). The two password fields travel together:
 * either one alone is refused on the one that is missing. Time zone and theme
 * are preferences, `PATCH /auth/me/preferences`.
 */
export const updateUserSchema = z
  .strictObject({
    name: nameSchema,
    avatar_url: z
      .url({
        protocol: /^https$/,
        error: "Use an https:// image address.",
      })
      .max(2_048, "That address is too long.")
      .nullable(),
    password: z
      .string()
      .min(1, "Enter a new password.")
      .max(1_024, "That password is too long."),
    current_password: z
      .string()
      .min(1, "Enter your current password.")
      .max(1_024, "That password is too long."),
  })
  .partial()
  .superRefine((body, context) => {
    if (body.password !== undefined && body.current_password === undefined) {
      context.addIssue({
        code: "custom",
        path: ["current_password"],
        message: "Enter your current password to set a new one.",
      })
    }
    if (body.current_password !== undefined && body.password === undefined) {
      context.addIssue({
        code: "custom",
        path: ["password"],
        message: "Enter the new password.",
      })
    }
  })
export type UpdateUser = z.infer<typeof updateUserSchema>

/**
 * One live session of the signed-in account, as `GET /auth/sessions` lists it
 * (scope 01): where it was signed in from — the address and user agent as the
 * API stored them, which the web reads into "Firefox on macOS" — when it was
 * last used and when it will lapse unless used again, and whether it is the
 * session making the request.
 */
export const accountSessionSchema = z.strictObject({
  id: idSchema(ID_PREFIXES.session),
  /** The session behind this request's cookie. */
  current: z.boolean(),
  ip: z.string().max(64).nullable(),
  user_agent: z.string().max(1_024).nullable(),
  last_seen_at: timestampSchema,
  created_at: timestampSchema,
  /** Slides forward while the session is used (`sessionTtlDays`). */
  expires_at: timestampSchema,
})
export type AccountSession = z.infer<typeof accountSessionSchema>

/**
 * One User's shell preferences (scope 08). A User with no stored row gets the
 * defaults: `system` theme, the browser's zone, the sidebar open, no last
 * Workspace, onboarding not dismissed.
 */
export const userPreferencesSchema = z.strictObject({
  theme: z.enum(THEME),
  /** An IANA zone name; null means the browser's own. */
  timezone: timeZoneSchema.nullable(),
  sidebar_collapsed: z.boolean(),
  /** Where the app returns to. A stale id simply misses; nothing checks it. */
  last_workspace_id: idSchema(ID_PREFIXES.workspace).nullable(),
  /** The onboarding card was dismissed; its steps are derived, never stored. */
  onboarding_dismissed_at: timestampSchema.nullable(),
})
export type UserPreferences = z.infer<typeof userPreferencesSchema>

/** `PATCH /auth/me/preferences` — any subset; `null` clears a nullable field. */
export const updateUserPreferencesSchema = userPreferencesSchema.partial()
export type UpdateUserPreferences = z.infer<typeof updateUserPreferencesSchema>

/** A plan limit; null is unlimited. */
const limitSchema = z.int().nonnegative().nullable()

/**
 * `PLAN_LIMITS[plan]` exactly as the constant has it, keys included, so the
 * envelope a spec compares with the constant is the constant.
 */
const planLimitsSchema = z.strictObject({
  seats: limitSchema,
  projects: limitSchema,
  generationsPerMonth: limitSchema,
  chatMessagesPerMonth: limitSchema,
}) satisfies z.ZodType<PlanLimits>

/**
 * `GET /auth/me`: everything the shell needs in one call. Each Workspace
 * carries the caller's role in it and what its plan allows, computed on the
 * server from `PLAN_LIMITS` and `PLAN_FEATURES`; the web never recomputes
 * either. Projects are not in it: they are a list of their own.
 */
export const sessionEnvelopeSchema = z.strictObject({
  user: userSchema,
  preferences: userPreferencesSchema,
  workspaces: z.array(
    z.strictObject({
      id: idSchema(ID_PREFIXES.workspace),
      name: nameSchema,
      slug: slugSchema,
      role: z.enum(MEMBER_ROLE),
      plan: z.enum(PLAN),
      limits: planLimitsSchema,
      features: z.array(z.enum(FEATURES)),
    })
  ),
})
export type SessionEnvelope = z.infer<typeof sessionEnvelopeSchema>
