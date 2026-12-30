import { APP_NAME } from "@acme/shared/constants/app"

import { Action } from "../components/action.js"
import { Layout, Paragraph } from "../components/layout.js"

export interface WelcomeEmailProps {
  name: string
  /** `APP_URL/dashboard`. */
  url: string
}

/** Sent once, when the account's address is confirmed for the first time. */
export function WelcomeEmail({ name, url }: WelcomeEmailProps) {
  return (
    <Layout
      preview={`Your ${APP_NAME} workspace is ready.`}
      heading={`Welcome to ${APP_NAME}, ${name}`}
    >
      <Paragraph>
        Your email address is confirmed and your workspace is ready. Start a
        project or invite your team from the dashboard.
      </Paragraph>
      <Action href={url}>Go to your dashboard</Action>
    </Layout>
  )
}

/** Sample data for the preview server (`pnpm --filter @acme/email preview`). */
WelcomeEmail.PreviewProps = {
  name: "Ada",
  url: "http://localhost:3000/dashboard",
} satisfies WelcomeEmailProps

export default WelcomeEmail
