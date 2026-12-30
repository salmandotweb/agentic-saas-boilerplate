import { APP_NAME } from "@acme/shared/constants/app"

import { Action } from "../components/action.js"
import { Layout, Note, Paragraph } from "../components/layout.js"
import { span } from "../wording.js"

export interface PasswordResetEmailProps {
  name: string
  /** How many hours the link works; a mail an older deploy queued has none. */
  expiresInHours?: number
  /** `APP_URL/reset?token=…`: the page that takes the new password. */
  url: string
}

/** Sent when someone asks to reset the account's password. */
export function PasswordResetEmail({
  name,
  expiresInHours,
  url,
}: PasswordResetEmailProps) {
  const works = expiresInHours
    ? `The link works once, for ${span(expiresInHours, "hour")}.`
    : "The link works once."
  return (
    <Layout
      preview={`Choose a new password for your ${APP_NAME} account.`}
      heading="Reset your password"
    >
      <Paragraph>
        {`Hi ${name}, someone asked to reset the password for your ${APP_NAME} account. If it was you, choose a new one.`}
      </Paragraph>
      <Action href={url}>Choose a new password</Action>
      <Note>
        {`${works} If you did not ask to reset your password, you can ignore this email; your password has not changed.`}
      </Note>
    </Layout>
  )
}

/** Sample data for the preview server (`pnpm --filter @acme/email preview`). */
PasswordResetEmail.PreviewProps = {
  name: "Ada",
  expiresInHours: 1,
  url: "http://localhost:3000/reset?token=preview-token",
} satisfies PasswordResetEmailProps

export default PasswordResetEmail
