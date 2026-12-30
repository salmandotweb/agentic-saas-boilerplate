"use client"

import { useEffect, useRef } from "react"

import { useRememberWorkspace, useSession } from "@/hooks/use-session"

/**
 * Moves the switcher to the Workspace of the item whose page is open — a
 * Project's, which a link can reach from another Workspace, since item
 * routes are by id (ADR-006; scope 08: an item route opened from a link
 * moves the switcher to that item's Workspace). Once only: inside the active
 * Workspace it writes nothing, and a write that failed is not retried on
 * every render; the page shows the item either way. Renders nothing.
 */
export function RememberWorkspace({ workspaceId }: { workspaceId: string }) {
  const { workspace } = useSession()
  const { mutate } = useRememberWorkspace()
  const asked = useRef<string | null>(null)
  const moves = workspace?.id !== workspaceId

  useEffect(() => {
    if (!moves || asked.current === workspaceId) return
    asked.current = workspaceId
    mutate(workspaceId)
  }, [moves, mutate, workspaceId])

  return null
}
