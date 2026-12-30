import { describe, expect, it } from "vitest"
import type { z } from "zod"

import { newId } from "../types/ids.js"
import { listAuditEventsQuerySchema } from "./audit.js"
import {
  createServiceTokenSchema,
  oauthCallbackSchema,
  oauthStartSchema,
} from "./auth-access.js"
import { pageQuerySchema } from "./common.js"
import { inviteMemberSchema, updateMemberSchema } from "./member.js"
import {
  createProjectSchema,
  listProjectsQuerySchema,
  updateProjectSchema,
} from "./project.js"
import {
  confirmPasswordResetSchema,
  loginSchema,
  registerSchema,
  requestPasswordResetSchema,
  updateUserPreferencesSchema,
  updateUserSchema,
  verifyEmailSchema,
} from "./user.js"
import {
  createWorkspaceSchema,
  transferWorkspaceSchema,
  updateWorkspaceSchema,
} from "./workspace.js"

/** An emailed single-use token, as the `/verify` and `/reset` pages post it. */
const TOKEN = "k3Jd8s0aQ1v7mZrT2pX9yB4nW6cE5fH0gL1iU8oR3tY"

/** The CSRF nonce an OAuth provider hands back to the callback. */
const OAUTH_STATE = "Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0"

/**
 * Every body and query a route binds with `ZodBodyPipe` or `ZodQueryPipe`
 * (ADR-002), beside one request it accepts, written as the wire carries it.
 * A new route's schema joins this list.
 */
const REQUESTS: Record<
  string,
  readonly [schema: z.ZodObject, request: Record<string, unknown>]
> = {
  registerSchema: [
    registerSchema,
    {
      email: "ada@example.com",
      password: "correct horse battery staple",
      name: "Ada Lovelace",
    },
  ],
  loginSchema: [
    loginSchema,
    { email: "ada@example.com", password: "correct horse battery staple" },
  ],
  verifyEmailSchema: [verifyEmailSchema, { token: TOKEN }],
  requestPasswordResetSchema: [
    requestPasswordResetSchema,
    { email: "ada@example.com" },
  ],
  confirmPasswordResetSchema: [
    confirmPasswordResetSchema,
    { token: TOKEN, password: "a brand new passphrase" },
  ],
  updateUserSchema: [updateUserSchema, { name: "Ada King" }],
  updateUserPreferencesSchema: [updateUserPreferencesSchema, { theme: "dark" }],
  oauthStartSchema: [oauthStartSchema, { intent: "link", next: "/settings" }],
  oauthCallbackSchema: [
    oauthCallbackSchema,
    { state: OAUTH_STATE, code: "4/0AbCdEf" },
  ],
  createWorkspaceSchema: [
    createWorkspaceSchema,
    { name: "Analytical Engines" },
  ],
  updateWorkspaceSchema: [updateWorkspaceSchema, { slug: "engines" }],
  transferWorkspaceSchema: [transferWorkspaceSchema, { user_id: newId("usr") }],
  inviteMemberSchema: [
    inviteMemberSchema,
    { email: "sam@example.com", role: "viewer" },
  ],
  updateMemberSchema: [updateMemberSchema, { role: "admin" }],
  pageQuerySchema: [pageQuerySchema, { limit: "10" }],
  createProjectSchema: [createProjectSchema, { name: "Website relaunch" }],
  updateProjectSchema: [updateProjectSchema, { archived: true }],
  listProjectsQuerySchema: [
    listProjectsQuerySchema,
    { include_archived: "true" },
  ],
  createServiceTokenSchema: [
    createServiceTokenSchema,
    { name: "Deploy bot", scopes: ["projects:read"], expires_in_days: 90 },
  ],
  listAuditEventsQuerySchema: [
    listAuditEventsQuerySchema,
    { event: "member.joined", from: "2026-09-01T00:00:00Z" },
  ],
}

describe("request schemas", () => {
  // The Workspace comes from the session and the route, never from a body or
  // a query a caller could point at somebody else's (architecture 02).
  it.each(Object.entries(REQUESTS))(
    "%s never carries the tenant: no workspace_id, no project_id",
    (_name, [schema]) => {
      const keys = Object.keys(schema.shape)
      expect(keys).not.toContain("workspace_id")
      expect(keys).not.toContain("project_id")
    }
  )

  it.each(Object.entries(REQUESTS))(
    "%s is strict, so an unknown key is refused rather than dropped",
    (_name, [schema, request]) => {
      expect(schema.safeParse(request).success).toBe(true)
      const unknown = schema.safeParse({ ...request, an_unknown_key: true })
      expect(unknown.error?.issues).toEqual([
        expect.objectContaining({
          code: "unrecognized_keys",
          keys: ["an_unknown_key"],
        }),
      ])
    }
  )
})

interface Refusal {
  name: string
  refusal: string
  schema: z.ZodObject
  request: Record<string, unknown>
  /** Where the one issue lands: the API returns it as `errors[].path`. */
  path: readonly PropertyKey[]
}

/**
 * The refusals a route relies on its schema for, each with the field it is
 * reported on, which is where the web shows the message.
 */
const REFUSALS: readonly Refusal[] = [
  {
    name: "registerSchema",
    refusal: "an address that is not one",
    schema: registerSchema,
    request: { email: "ada", password: "hunter22", name: "Ada" },
    path: ["email"],
  },
  {
    name: "registerSchema",
    refusal: "a name that is only spaces",
    schema: registerSchema,
    request: { email: "ada@example.com", password: "hunter22", name: "   " },
    path: ["name"],
  },
  {
    name: "loginSchema",
    refusal: "an empty password",
    schema: loginSchema,
    request: { email: "ada@example.com", password: "" },
    path: ["password"],
  },
  {
    name: "verifyEmailSchema",
    refusal: "a link that lost its token",
    schema: verifyEmailSchema,
    request: { token: "  " },
    path: ["token"],
  },
  {
    name: "requestPasswordResetSchema",
    refusal: "an address that is not one",
    schema: requestPasswordResetSchema,
    request: { email: "not an address" },
    path: ["email"],
  },
  {
    name: "confirmPasswordResetSchema",
    refusal: "an empty new password",
    schema: confirmPasswordResetSchema,
    request: { token: TOKEN, password: "" },
    path: ["password"],
  },
  {
    name: "updateUserSchema",
    refusal: "a new password without the current one",
    schema: updateUserSchema,
    request: { password: "a brand new passphrase" },
    path: ["current_password"],
  },
  {
    name: "updateUserPreferencesSchema",
    refusal: "an offset PostgreSQL would read with its sign reversed",
    schema: updateUserPreferencesSchema,
    request: { timezone: "+05:00" },
    path: ["timezone"],
  },
  {
    name: "oauthStartSchema",
    refusal: "an intent it does not know",
    schema: oauthStartSchema,
    request: { intent: "sign_up" },
    path: ["intent"],
  },
  {
    name: "oauthCallbackSchema",
    refusal: "a state too short to be one it issued",
    schema: oauthCallbackSchema,
    request: { state: "short", code: "4/0AbCdEf" },
    path: ["state"],
  },
  {
    name: "createWorkspaceSchema",
    refusal: "a slug that is not one",
    schema: createWorkspaceSchema,
    request: { name: "Acme", slug: "Not A Slug" },
    path: ["slug"],
  },
  {
    name: "updateWorkspaceSchema",
    refusal: "a name cleared to null",
    schema: updateWorkspaceSchema,
    request: { name: null },
    path: ["name"],
  },
  {
    name: "transferWorkspaceSchema",
    refusal: "a Workspace id where a User's belongs",
    schema: transferWorkspaceSchema,
    request: { user_id: newId("ws") },
    path: ["user_id"],
  },
  {
    name: "inviteMemberSchema",
    refusal: "an invitation to own the Workspace",
    schema: inviteMemberSchema,
    request: { email: "sam@example.com", role: "owner" },
    path: ["role"],
  },
  {
    name: "updateMemberSchema",
    refusal: "a change to owner, which only a transfer makes",
    schema: updateMemberSchema,
    request: { role: "owner" },
    path: ["role"],
  },
  {
    name: "pageQuerySchema",
    refusal: "more rows than the API serves",
    schema: pageQuerySchema,
    request: { limit: "101" },
    path: ["limit"],
  },
  {
    name: "createProjectSchema",
    refusal: "a reserved slug",
    schema: createProjectSchema,
    request: { name: "New", slug: "new" },
    path: ["slug"],
  },
  {
    name: "updateProjectSchema",
    refusal: "a name cleared to null",
    schema: updateProjectSchema,
    request: { name: null },
    path: ["name"],
  },
  {
    name: "listProjectsQuerySchema",
    refusal: "a flag that is not true or false",
    schema: listProjectsQuerySchema,
    request: { include_archived: "yes" },
    path: ["include_archived"],
  },
  {
    name: "createServiceTokenSchema",
    refusal: "a token with no permission",
    schema: createServiceTokenSchema,
    request: { name: "Deploy bot", scopes: [], expires_in_days: 30 },
    path: ["scopes"],
  },
  {
    name: "createServiceTokenSchema",
    refusal: "the same permission twice",
    schema: createServiceTokenSchema,
    request: {
      name: "Deploy bot",
      scopes: ["projects:read", "projects:read"],
      expires_in_days: 30,
    },
    path: ["scopes"],
  },
  {
    name: "createServiceTokenSchema",
    refusal: "a permission no route checks",
    schema: createServiceTokenSchema,
    request: {
      name: "Deploy bot",
      scopes: ["members:write"],
      expires_in_days: 30,
    },
    path: ["scopes", 0],
  },
  {
    name: "createServiceTokenSchema",
    refusal: "a lifetime the form does not offer",
    schema: createServiceTokenSchema,
    request: {
      name: "Deploy bot",
      scopes: ["projects:read"],
      expires_in_days: 7,
    },
    path: ["expires_in_days"],
  },
  {
    name: "listAuditEventsQuerySchema",
    refusal: "a window that ends before it starts",
    schema: listAuditEventsQuerySchema,
    request: { from: "2026-09-26T12:00:00Z", to: "2026-09-01T00:00:00Z" },
    path: ["to"],
  },
]

describe("request refusals", () => {
  it("covers every request schema at least once", () => {
    const covered = new Set(REFUSALS.map((row) => row.name))
    expect(Object.keys(REQUESTS).filter((name) => !covered.has(name))).toEqual(
      []
    )
  })

  it.each(REFUSALS)(
    "$name refuses $refusal, on the field to fix",
    ({ schema, request, path }) => {
      const parsed = schema.safeParse(request)
      expect(parsed.error?.issues.map((issue) => issue.path)).toEqual([path])
    }
  )
})
