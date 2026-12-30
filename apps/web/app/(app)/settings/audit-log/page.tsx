import { EmptyState } from "@acme/ui/components/empty-state"
import { LockIcon } from "lucide-react"
import type { Metadata } from "next"

import { NoWorkspace } from "@/components/no-workspace"
import { PlanFeatureNotice } from "@/components/plan-feature-notice"
import { auditLogFilters } from "@/features/audit-log/audit-log-filters"
import { AuditLog } from "@/features/audit-log/components/audit-log"
import { readAuditLog } from "@/features/audit-log/read-audit-log"
import { activeWorkspace } from "@/lib/active-workspace"
import { roleAllows, whoMay } from "@/lib/roles"
import { requireSession } from "@/lib/session"

export const metadata: Metadata = { title: "Audit log" }

/**
 * Settings → Audit log (scope 04): who did what in the active Workspace,
 * for `admin` and above on a plan with the feature. Below the floor the
 * page names who can read it, and on a plan without it which plan has it —
 * each instead of the API's `403`. The filters ride in the URL.
 */
export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const workspace = activeWorkspace(await requireSession())
  if (!workspace) return <NoWorkspace />
  if (!workspace.features.includes("audit_log"))
    return <PlanFeatureNotice feature="audit_log" role={workspace.role} />
  if (!roleAllows(workspace.role, "readAuditLog"))
    return (
      <EmptyState
        icon={<LockIcon />}
        title="The audit log is for admins"
        description={`${whoMay("readAuditLog", { sentenceStart: true })} can read it.`}
      />
    )

  const { filters, invalid } = auditLogFilters(await searchParams)
  const { page, members } = await readAuditLog(workspace.id, filters)
  return (
    <AuditLog
      // A new filter is a new list, not an older page of this one.
      key={JSON.stringify(filters)}
      workspaceId={workspace.id}
      filters={filters}
      invalidFilters={invalid}
      initialPage={page}
      members={members}
    />
  )
}
