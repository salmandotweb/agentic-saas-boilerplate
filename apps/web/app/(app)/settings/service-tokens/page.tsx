import type { Metadata } from "next"

import { NoWorkspace } from "@/components/no-workspace"
import { PlanFeatureNotice } from "@/components/plan-feature-notice"
import { ServiceTokensSettings } from "@/features/settings/components/service-tokens-settings"
import { activeWorkspace } from "@/lib/active-workspace"
import { roleAllows } from "@/lib/roles"
import { requireSession } from "@/lib/session"

export const metadata: Metadata = { title: "Service tokens" }

/**
 * Settings → Service tokens (scope 05): the Workspace's API keys for scripts
 * and other tools, each scoped to what it may do and revoked at once. Every
 * Member may open the page; `admin` and above create and revoke. On a plan
 * without the feature the page says which plan has it.
 */
export default async function ServiceTokensPage() {
  const workspace = activeWorkspace(await requireSession())
  if (!workspace) return <NoWorkspace />
  if (!workspace.features.includes("service_tokens"))
    return <PlanFeatureNotice feature="service_tokens" role={workspace.role} />

  return (
    <ServiceTokensSettings
      workspaceId={workspace.id}
      canManage={roleAllows(workspace.role, "manageServiceTokens")}
    />
  )
}
