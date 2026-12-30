import { PageHeader } from "@acme/ui/components/page-header"
import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { RememberWorkspace } from "@/components/remember-workspace"
import { __Pascal__Details } from "@/features/__kebabs__/components/__kebab__-details"
import { __Pascal__Settings } from "@/features/__kebabs__/components/__kebab__-settings"
import { read__Pascal__ } from "@/features/__kebabs__/read-__kebab__"
import { roleAllows } from "@/lib/roles"
import { requireSession } from "@/lib/session"

type __Pascal__PageProps = { params: Promise<{ __camel__Id: string }> }

export async function generateMetadata({
  params,
}: __Pascal__PageProps): Promise<Metadata> {
  const __camel__ = await read__Pascal__((await params).__camel__Id)
  return { title: __camel__?.name ?? "__Human__" }
}

/**
 * One __human__, by its id alone (ADR-006): it opens from any context, and
 * opening it moves the workspace switcher to its Workspace. An unknown or
 * foreign id is a 404 inside the shell. The caller's role is the one they
 * hold in the __human__'s own Workspace, from the envelope: `member` and
 * above rename and delete it, the floors the API enforces.
 */
export default async function __Pascal__Page({ params }: __Pascal__PageProps) {
  const { __camel__Id } = await params
  const [session, __camel__] = await Promise.all([
    requireSession(),
    read__Pascal__(__camel__Id),
  ])
  if (!__camel__) notFound()
  const membership = session.workspaces.find(
    (workspace) => workspace.id === __camel__.workspace_id
  )
  if (!membership) notFound()

  return (
    <div className="flex flex-col gap-10">
      <RememberWorkspace workspaceId={__camel__.workspace_id} />
      <PageHeader eyebrow="__Human__" title={__camel__.name} />
      <__Pascal__Details __camel__={__camel__} />
      <__Pascal__Settings
        __camel__={__camel__}
        canEdit={roleAllows(membership.role, "edit__Pascals__")}
      />
    </div>
  )
}
