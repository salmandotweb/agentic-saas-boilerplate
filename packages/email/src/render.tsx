import type { ReactElement } from "react"
import { render as renderHtml, toPlainText } from "react-email"

import { PasswordResetEmail } from "./emails/password-reset.js"
import { VerifyEmail } from "./emails/verify-email.js"
import { WelcomeEmail } from "./emails/welcome.js"
import { WorkspaceInvitationEmail } from "./emails/workspace-invitation.js"
import {
  linkFor,
  type ParsedProps,
  parseProps,
  subjectFor,
  type TemplateName,
  type TemplateProps,
} from "./templates.js"

export interface RenderOptions {
  /**
   * The web app's origin (`APP_URL`), trailing slash or not: the
   * verification, reset and dashboard links start there.
   */
  appUrl: string
}

/** A mail ready to send: what `ResendTransport` posts and `LogTransport` logs. */
export interface RenderedEmail {
  subject: string
  html: string
  /** The plain-text part, drawn from the HTML: the button as its label and link. */
  text: string
  /** The one link the mail exists to deliver, which both parts carry. */
  link: string
}

/** Each template's email, given its parsed props and its link. */
const VIEWS: {
  [Name in TemplateName]: (
    props: ParsedProps<Name>,
    link: string
  ) => ReactElement
} = {
  "workspace-invitation": (props, link) => (
    <WorkspaceInvitationEmail
      workspaceName={props.workspaceName}
      inviterName={props.inviterName}
      role={props.role}
      expiresAt={props.expiresAt}
      expiresInDays={props.expiresInDays}
      url={link}
    />
  ),
  welcome: ({ name }, link) => <WelcomeEmail name={name} url={link} />,
  "verify-email": ({ name, expiresInHours }, link) => (
    <VerifyEmail name={name} expiresInHours={expiresInHours} url={link} />
  ),
  "password-reset": ({ name, expiresInHours }, link) => (
    <PasswordResetEmail
      name={name}
      expiresInHours={expiresInHours}
      url={link}
    />
  ),
}

/**
 * The text part keeps each heading as written rather than upper-casing it,
 * html-to-text's default; React Email already leaves out images and
 * anything marked `data-skip-in-text`.
 */
const TEXT_OPTIONS: Parameters<typeof toPlainText>[1] = {
  selectors: [{ selector: "h1", options: { uppercase: false } }],
}

/**
 * Renders a template to its subject, HTML, plain text and link. The props
 * are parsed first, so a job written by an older deploy or a caller that
 * cast its way past the types gets `EmailPropsError`, naming the fields and
 * none of their values, before anything is drawn.
 */
export async function render<Name extends TemplateName>(
  template: Name,
  props: TemplateProps<Name>,
  options: RenderOptions
): Promise<RenderedEmail> {
  const parsed = parseProps(template, props)
  const link = linkFor(template, parsed, options.appUrl)
  const html = await renderHtml(VIEWS[template](parsed, link))
  return {
    subject: subjectFor(template, parsed),
    html,
    text: toPlainText(html, TEXT_OPTIONS),
    link,
  }
}
