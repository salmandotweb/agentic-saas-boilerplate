import { APP_NAME } from "@acme/shared/constants/app"

import { Action } from "../components/action.js"
import { Layout, Note, Paragraph } from "../components/layout.js"
import { span } from "../wording.js"

export interface VerifyEmailProps {
  name: string
  /** How many hours the link works; a mail an older deploy queued has none. */
  expiresInHours?: number
  /** `APP_URL/verify?token=…`: following it confirms the address. */
  url: string
}

/** Sent on sign-up and on a resend, until the address is confirmed. */
export function VerifyEmail({ name, expiresInHours, url }: VerifyEmailProps) {
  const works = expiresInHours
    ? `The link works for ${span(expiresInHours, "hour")}. `
    : ""
  return (
    <Layout
      preview={`Confirm your email address to finish setting up your ${APP_NAME} account.`}
      heading="Confirm your email address"
    >
      <Paragraph>
        {`Hi ${name}, confirm your email address to finish setting up your ${APP_NAME} account.`}
      </Paragraph>
      <Action href={url}>Confirm email address</Action>
      <Note>
        {`${works}If you did not sign up for ${APP_NAME}, you can ignore this email.`}
      </Note>
    </Layout>
  )
}

/** Sample data for the preview server (`pnpm --filter @acme/email preview`). */
VerifyEmail.PreviewProps = {
  name: "Ada",
  expiresInHours: 24,
  url: "http://localhost:3000/verify?token=preview-token",
} satisfies VerifyEmailProps

export default VerifyEmail
