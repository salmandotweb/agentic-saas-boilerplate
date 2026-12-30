"use client"

import type { GrantableRole } from "@acme/shared/schemas"
import { useRef, useState } from "react"

import { problemDetail } from "@/features/auth/problem"
import { newIdempotencyKey, planLimitOf } from "@/lib/api"

import type { InviteResult } from "../components/invite-dialog"
import { useInviteMember } from "./use-members"

/**
 * One run of the invite dialog (scope 02 § UI): one
 * `POST /workspaces/:workspaceId/members` per address, in order, each
 * address's outcome kept beside it — a `403 plan_limit_reached` as the limit
 * — and `afterEach` once each send settles, so whatever counts the seats
 * moves with it. The Members page refreshes its invitations there; the
 * dashboard's onboarding card refreshes the route, which ticks "invite a
 * teammate" in place.
 *
 * Each send carries an `Idempotency-Key`, one per address and role for as
 * long as the dialog stays open: sending a refused address again — a lost
 * connection, a timeout — repeats its key with the same body, so an invite
 * that did land is answered with its first invitation and no second link is
 * mailed. Another role is another request, with a key of its own, and a
 * dialog opened again starts with none (architecture 04 § Idempotency).
 */
export function useInviteRun(workspaceId: string, afterEach: () => unknown) {
  const invite = useInviteMember(workspaceId)
  const [sending, setSending] = useState(false)
  const [results, setResults] = useState<Record<string, InviteResult>>({})
  const keys = useRef(new Map<string, string>())

  function keyFor(email: string, role: GrantableRole): string {
    const action = `${role} ${email}`
    const known = keys.current.get(action)
    if (known) return known
    const minted = newIdempotencyKey()
    keys.current.set(action, minted)
    return minted
  }

  async function send(emails: readonly string[], role: GrantableRole) {
    setSending(true)
    try {
      for (const email of emails) {
        setResults((current) => ({
          ...current,
          [email]: { status: "sending" },
        }))
        try {
          await invite.mutateAsync({
            email,
            role,
            idempotencyKey: keyFor(email, role),
          })
          setResults((current) => ({ ...current, [email]: { status: "sent" } }))
        } catch (error) {
          setResults((current) => ({
            ...current,
            [email]: {
              status: "refused",
              message: problemDetail(error),
              planLimit: planLimitOf(error),
            },
          }))
        }
        await afterEach()
      }
    } finally {
      setSending(false)
    }
  }

  return {
    sending,
    results,
    send: (emails: readonly string[], role: GrantableRole) =>
      void send(emails, role),
    /** Forget the last run's outcomes and keys, as the dialog closes. */
    reset: () => {
      keys.current.clear()
      setResults({})
    },
  }
}
