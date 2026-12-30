import { ShellFrame } from "@/components/app-shell"
import { ShellCommands } from "@/components/command-palette"
import { VerifyEmailNotice } from "@/features/auth/components/verify-email-notice"
import { SessionProvider } from "@/hooks/use-session"
import { requireSession } from "@/lib/session"

/**
 * The authenticated shell, and the session gate (ADR-006; architecture
 * 05 § The session). `proxy.ts` has already sent a visitor with no cookie to
 * sign in; a cookie proves nothing, so this reads `GET /auth/me` with it and
 * sends an expired or revoked one to `/sign-in?next=<this path>`. Nothing
 * under `(app)` renders without a live session.
 *
 * The envelope feeds the rail, the switcher, the palette and every client
 * component through `SessionProvider`, which also puts the account's stored
 * theme on this browser. `ShellCommands` holds the `⌘K` palette and the
 * keyboard shortcuts; `ShellFrame` the rail, its sheet below 768, the top
 * bar and the page's width and outer padding — pages never add their own
 * wrapper.
 */
export default async function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const session = await requireSession()

  return (
    <SessionProvider session={session}>
      <ShellCommands>
        <ShellFrame
          // Scope 01: on every app page while the address is unconfirmed.
          notice={<VerifyEmailNotice user={session.user} />}
        >
          {children}
        </ShellFrame>
      </ShellCommands>
    </SessionProvider>
  )
}
