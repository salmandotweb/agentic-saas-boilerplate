"use client"

import { ConceptLink } from "@/components/concept-link"

import { Button } from "@acme/ui/components/button"
import { EmptyState } from "@acme/ui/components/empty-state"
import { CompassIcon, PlusIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import { useState } from "react"

import { CreateWorkspaceDialog } from "@/features/settings/components/new-workspace"
import { useSwitchWorkspace } from "@/hooks/use-session"

/**
 * What a Workspace's page shows a User who belongs to none — possible once
 * the last Workspace they were in is deleted, or they are removed from it or
 * leave it. Such a User may still create a Workspace (`POST /workspaces`,
 * scope 01 § API) or accept an invitation, so the page offers the first and
 * names the second. It is the whole page, so its title is the page's `h1`.
 */
export function NoWorkspaceView({ onCreate }: { onCreate: () => void }) {
  return (
    <EmptyState
      headingLevel={1}
      icon={<CompassIcon aria-hidden />}
      title="You are not in a workspace"
      description="Create a workspace, or open an invitation from your team."
      action={
        <Button size="sm" onClick={onCreate}>
          <PlusIcon aria-hidden data-icon="inline-start" />
          Create workspace
        </Button>
      }
    >
      <ConceptLink slug="concepts/workspace" />
    </EmptyState>
  )
}

/**
 * `NoWorkspaceView` with the switcher's own create dialog: the new Workspace
 * is switched to at once, landing on its `/dashboard`, and should that switch
 * fail the route is read again, which lists it.
 */
export function NoWorkspace() {
  const [creating, setCreating] = useState(false)
  const switchWorkspace = useSwitchWorkspace()
  const router = useRouter()

  return (
    <>
      <NoWorkspaceView onCreate={() => setCreating(true)} />
      <CreateWorkspaceDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(id) =>
          switchWorkspace.mutate(id, { onError: () => router.refresh() })
        }
      />
    </>
  )
}
