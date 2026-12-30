import { PageHeader } from "@acme/ui/components/page-header"

import { type RouteTab, RouteTabs } from "@/components/route-tabs"
import { ACCOUNT_ROUTES } from "@/lib/routes"
import { requireSession } from "@/lib/session"

/**
 * The account's tabs (scope 01; ADR-006's `/account` and
 * `/account/security`): the Profile and Security.
 */
const ACCOUNT_TABS: readonly RouteTab[] = [
  { href: ACCOUNT_ROUTES.profile, label: "Profile" },
  { href: ACCOUNT_ROUTES.security, label: "Security" },
]

/**
 * The signed-in account's own pages: the header and the tab row stay put
 * while a tab's page loads below them. Both belong to the User, the same
 * whichever Workspace is active, so a User in none reaches them too. The session
 * read is the `(app)` layout's, memoised for the request.
 */
export default async function AccountLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const { user } = await requireSession()

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-6">
        <PageHeader
          eyebrow={user.name}
          title="Account"
          description="Your profile, sign-in and how we reach you."
        />
        <RouteTabs label="Account" tabs={ACCOUNT_TABS} />
      </div>
      {children}
    </div>
  )
}
