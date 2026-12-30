import type { Metadata } from "next"

import { NoWorkspace } from "@/components/no-workspace"
import { checkoutReturnFor } from "@/features/billing/billing-state"
import { Billing } from "@/features/billing/components/billing"
import { readBilling } from "@/features/billing/read"
import { activeWorkspace } from "@/lib/active-workspace"
import { roleAllows } from "@/lib/roles"
import { requireSession, withSession } from "@/lib/session"

export const metadata: Metadata = { title: "Billing" }

/**
 * Settings → Billing (scope 06): the Workspace's plan and where its
 * subscription stands, which every Member may read; the owner buys Pro here
 * through the payment provider's hosted checkout and manages it in the
 * provider's portal. `?checkout=done&workspace=` is the checkout's return,
 * which — for this Workspace's checkout — waits for the provider's webhook
 * rather than trusting the redirect (ADR-011).
 */
export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{
    checkout?: string | string[]
    workspace?: string | string[]
  }>
}) {
  const [session, query] = await Promise.all([requireSession(), searchParams])
  const workspace = activeWorkspace(session)
  if (!workspace) return <NoWorkspace />

  const billing = await withSession((init) => readBilling(workspace.id, init))

  return (
    <Billing
      workspaceId={workspace.id}
      initial={billing}
      canManage={roleAllows(workspace.role, "manageBilling")}
      returned={checkoutReturnFor(query, workspace.id)}
    />
  )
}
