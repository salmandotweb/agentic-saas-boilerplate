import { APP_NAME } from "@acme/shared/constants/app"
import { z } from "zod"

/**
 * The template registry: every mail the product sends, by the name a
 * `send-mail` job carries — the props it needs, its subject and the one link
 * it exists to deliver. The API names and types mail from here (its
 * `mail/core/templates.ts` re-exports it), and `render()` draws each one.
 *
 * The set is closed so `MailService.send()` can check `props` against the
 * template being sent: a producer cannot enqueue a job the renderer will
 * later refuse, a failure that would otherwise surface in the worker, hours
 * later, rather than in the request that caused it.
 *
 * This module holds no React: the API's HTTP process imports it as
 * `@acme/email/templates` and never loads the renderer, which only the
 * worker needs. Add a template here, its email under `emails/`, its view in
 * `render.tsx` and its cases in `render.test.ts`, in one change.
 */

/** The web pages a mail links to, as the registry's web route table spells them. */
export const PAGES = {
  verify: "/verify",
  reset: "/reset",
  dashboard: "/dashboard",
} as const

const text = z.string().min(1)

/**
 * How long a mail's link works, as the producer's config counts it. Optional:
 * a job an older deploy queued carries none, and its mail leaves the length
 * out rather than failing.
 */
const lifetime = z.number().int().positive().optional()

/**
 * What each template needs. Parsed again when it is rendered: a `send-mail`
 * job may have been written by an older deploy, and its payload schema only
 * knows `props` as a record.
 */
const PROPS = {
  /**
   * `POST /workspaces/:workspaceId/members` and `…/invitations/:id/resend`.
   * `acceptUrl` is `APP_URL` plus `/invite/:token` and works until
   * `expiresAt`, `expiresInDays` after it was sent; the same link goes to an
   * address with an account.
   */
  "workspace-invitation": z.object({
    workspaceName: text,
    inviterName: text,
    role: text,
    acceptUrl: z.url({ protocol: /^https?$/ }),
    expiresAt: z.iso.datetime({ offset: true }),
    expiresInDays: lifetime,
  }),
  /** After the address is confirmed for the first time: the account is ready. */
  welcome: z.object({ name: text }),
  /** Sign-up and `POST /auth/verify/resend`; the link opens `/verify?token=`. */
  "verify-email": z.object({
    name: text,
    token: text,
    expiresInHours: lifetime,
  }),
  /** `POST /auth/reset`; the link opens `/reset?token=` and works once. */
  "password-reset": z.object({
    name: text,
    token: text,
    expiresInHours: lifetime,
  }),
}

export type TemplateName = keyof typeof PROPS

/** What a producer passes for `template`: checked at the call site. */
export type TemplateProps<Name extends TemplateName> = z.input<
  (typeof PROPS)[Name]
>

export type TemplatePropsMap = { [Name in TemplateName]: TemplateProps<Name> }

/** The props once parsed: what `link` and an email's view receive. */
export type ParsedProps<Name extends TemplateName> = z.output<
  (typeof PROPS)[Name]
>

export const TEMPLATE_NAMES = Object.keys(PROPS) as [
  TemplateName,
  ...TemplateName[],
]

/**
 * Each names the product and puts no article before it: `pnpm init:project`
 * renames the product, and "an Acme" would become "an Nimbus". An
 * invitation's says who sent it and to where, which is what makes it worth
 * opening; the workspaces module sends "A teammate" and "their workspace"
 * for a missing name, and it reads with either.
 */
const SUBJECTS: {
  [Name in TemplateName]: (props: ParsedProps<Name>) => string
} = {
  "workspace-invitation": ({ inviterName, workspaceName }) =>
    `${inviterName} invited you to ${workspaceName} on ${APP_NAME}`,
  welcome: () => `Welcome to ${APP_NAME}`,
  "verify-email": () => `Confirm your email address for ${APP_NAME}`,
  "password-reset": () => `Reset your ${APP_NAME} password`,
}

/**
 * The one link each mail exists to deliver. `origin` is `APP_URL` without
 * its trailing slashes; the invitation's link is built by the workspaces
 * module and arrives whole.
 */
const LINKS: {
  [Name in TemplateName]: (props: ParsedProps<Name>, origin: string) => string
} = {
  "workspace-invitation": ({ acceptUrl }) => acceptUrl,
  welcome: (_props, origin) => `${origin}${PAGES.dashboard}`,
  "verify-email": ({ token }, origin) => tokenLink(origin, PAGES.verify, token),
  "password-reset": ({ token }, origin) =>
    tokenLink(origin, PAGES.reset, token),
}

/** Props that do not fit their template: a permanent failure, never a retry. */
export class EmailPropsError extends Error {
  constructor(
    readonly template: TemplateName,
    /** The fields that are missing or malformed — never what they held. */
    readonly fields: string[]
  ) {
    super(
      `The ${template} mail cannot be rendered: ${fields.join(", ")} missing or malformed`
    )
    this.name = "EmailPropsError"
  }
}

export function isTemplateName(value: unknown): value is TemplateName {
  return (
    typeof value === "string" &&
    (TEMPLATE_NAMES as readonly string[]).includes(value)
  )
}

/**
 * The mail's subject, from its parsed props. A subject is one line: a name
 * someone typed with a line break in it is written on one.
 */
export function subjectFor<Name extends TemplateName>(
  template: Name,
  props: ParsedProps<Name>
): string {
  return SUBJECTS[template](props).replace(/\s+/g, " ").trim()
}

/**
 * `props` checked against `template`, or `EmailPropsError` naming the
 * fields that do not fit and none of their values: a value may be a token
 * or an address.
 */
export function parseProps<Name extends TemplateName>(
  template: Name,
  props: unknown
): ParsedProps<Name> {
  const result = PROPS[template].safeParse(props)
  if (!result.success) {
    const fields = result.error.issues.map(
      (issue) => issue.path.join(".") || "props"
    )
    throw new EmailPropsError(template, [...new Set(fields)])
  }
  // `PROPS[template]` is the schema `ParsedProps<Name>` is inferred from.
  return result.data as ParsedProps<Name>
}

/** The mail's link, starting at `appUrl` however it ends. */
export function linkFor<Name extends TemplateName>(
  template: Name,
  props: ParsedProps<Name>,
  appUrl: string
): string {
  return LINKS[template](props, appUrl.replace(/\/+$/, ""))
}

/** A page with the token as its query, encoded so no character ends it early. */
function tokenLink(origin: string, page: string, token: string): string {
  return `${origin}${page}?token=${encodeURIComponent(token)}`
}
