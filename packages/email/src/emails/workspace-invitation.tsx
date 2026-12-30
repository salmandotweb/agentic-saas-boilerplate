import { APP_NAME } from "@acme/shared/constants/app"

import { Action } from "../components/action.js"
import { Layout, Note, Paragraph } from "../components/layout.js"
import { span, utcDay } from "../wording.js"

export interface WorkspaceInvitationEmailProps {
  workspaceName: string
  inviterName: string
  role: string
  /** When the link stops working: an ISO 8601 moment, shown as its UTC day. */
  expiresAt: string
  /**
   * How many days the link works from when it was sent. A mail an older
   * deploy queued has none, and says the day alone.
   */
  expiresInDays?: number
  /** `APP_URL/invite/:token`: the invitation's landing. */
  url: string
}

/**
 * Sent to an invited address, which may or may not have an account yet. The
 * workspaces module sends "their workspace" and "A teammate" when it has no
 * name, so each sentence reads with either.
 */
export function WorkspaceInvitationEmail({
  workspaceName,
  inviterName,
  role,
  expiresAt,
  expiresInDays,
  url,
}: WorkspaceInvitationEmailProps) {
  const until = `until ${utcDay(expiresAt)}`
  const works = expiresInDays
    ? `for ${span(expiresInDays, "day")}, ${until}`
    : until
  return (
    <Layout
      preview={`${inviterName} invited you to join ${workspaceName} on ${APP_NAME}.`}
      heading={`Join ${workspaceName} on ${APP_NAME}`}
    >
      <Paragraph>
        {`${inviterName} invited you to join ${workspaceName} on ${APP_NAME}, with the ${role} role.`}
      </Paragraph>
      <Action href={url}>Accept invitation</Action>
      <Note>
        {`The invitation works ${works}. If you were not expecting it, you can ignore this email.`}
      </Note>
    </Layout>
  )
}

/** Sample data for the preview server (`pnpm --filter @acme/email preview`). */
WorkspaceInvitationEmail.PreviewProps = {
  workspaceName: "Northwind",
  inviterName: "Ada Lovelace",
  role: "member",
  expiresAt: "2026-10-02T09:30:00.000Z",
  expiresInDays: 7,
  url: "http://localhost:3000/invite/preview-token",
} satisfies WorkspaceInvitationEmailProps

export default WorkspaceInvitationEmail
