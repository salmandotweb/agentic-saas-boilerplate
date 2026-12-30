import { PageHeader } from "@acme/ui/components/page-header"
import type { Metadata } from "next"

import { NoWorkspace } from "@/components/no-workspace"
import { AiGenerations } from "@/features/ai/components/ai-generations"
import { readGenerations } from "@/features/ai/read"
import { activeWorkspace } from "@/lib/active-workspace"
import { roleAllows } from "@/lib/roles"
import { requireSession, withSession } from "@/lib/session"

export const metadata: Metadata = { title: "AI" }

/**
 * AI generations (scope 07): the active Workspace's prompts and the models'
 * answers, newest first, from `GET /workspaces/:workspaceId/ai-generations`.
 * `member` and above ask for one from the composer; a viewer reads them and
 * is told whom to ask. The first page is read here; the client polls while a
 * generation waits on the model and loads older ones on request.
 */
export default async function AiPage() {
  const workspace = activeWorkspace(await requireSession())
  if (!workspace) return <NoWorkspace />

  const firstPage = await withSession((init) =>
    readGenerations(workspace.id, null, init)
  )

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow={workspace.name}
        title="AI"
        description="Ask a model to draft, summarise or rewrite, and keep every answer here."
      />
      <AiGenerations
        // Another Workspace is another list, not a page of this one.
        key={workspace.id}
        workspaceId={workspace.id}
        canGenerate={roleAllows(workspace.role, "generateWithAi")}
        monthlyLimit={workspace.limits.generationsPerMonth}
        firstPage={firstPage}
      />
    </div>
  )
}
