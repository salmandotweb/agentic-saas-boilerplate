"use client"

import type { AcceptedInvitation } from "@acme/shared/schemas"
import { useMutation } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { apiData } from "@/lib/api"
import { HOME_ROUTE } from "@/lib/routes"

/**
 * `POST /invitations/:token/accept` — needs a session whose address is the
 * invited one. The API joins the Workspace and makes it the
 * User's `last_workspace_id`, so the dashboard the page lands on is that
 * Workspace's; the toast, which outlives the navigation, says which one it
 * is for a User who already belongs to others. A `401` goes through the
 * app-wide redirect, which brings the visitor back here after signing in.
 */
export function useAcceptInvitation(token: string) {
  const router = useRouter()
  return useMutation({
    mutationFn: () =>
      apiData<AcceptedInvitation>(
        `/invitations/${encodeURIComponent(token)}/accept`,
        { method: "POST" }
      ),
    onSuccess: (accepted) => {
      toast.success(acceptedMessage(accepted))
      router.replace(HOME_ROUTE)
      router.refresh()
    },
  })
}

/** The toast on arrival: which Workspace the User has just joined. */
export function acceptedMessage(accepted: AcceptedInvitation): string {
  return `You joined ${accepted.workspace_name}`
}
