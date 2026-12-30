/**
 * The email template registry, as the API reads it. Its one definition —
 * each mail's name, props, subject and link — is `@acme/email`'s
 * (`packages/email/src/templates.ts`), which also renders them; this module
 * re-exports the half that holds no React, so naming and typing a mail in the
 * HTTP process loads no renderer. Only the worker's transports render
 * (`mail.transport.ts`).
 *
 * Templates are a closed set so `MailService.send()` can type-check `props`
 * against the template being sent: `send-mail.job.ts` builds the job's
 * `template` enum from `TEMPLATE_NAMES`, and a job's payload stays the name
 * and its props, never rendered HTML.
 */
export {
  isTemplateName,
  TEMPLATE_NAMES,
  type TemplateName,
  type TemplateProps,
  type TemplatePropsMap,
} from "@acme/email/templates"
