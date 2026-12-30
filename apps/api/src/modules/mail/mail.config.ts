import { SUPPORT_EMAIL } from "@acme/shared/constants/app"

/** Config, not env: identical in every deployment of this code. */
export const mailConfig = {
  /** Recipients a single job may address. */
  maxRecipients: 20,
  /**
   * `From:` on everything the product sends. A placeholder on a reserved
   * domain until this product has one: set it, with `SUPPORT_EMAIL`, to an
   * address on the domain your mail provider has verified. A production
   * deployment with a public `APP_URL` refuses to start while either is a
   * placeholder (`config/validate-boot.ts`).
   */
  fromAddress: "Acme <no-reply@acme.test>",
  /** Where replies go when a template does not override it. */
  replyToAddress: SUPPORT_EMAIL,
  /**
   * Resend's send endpoint. `ResendTransport` posts here through
   * `OutboundHttp`, never through Resend's SDK (architecture 07).
   */
  resendEmailsUrl: "https://api.resend.com/emails",
} as const
