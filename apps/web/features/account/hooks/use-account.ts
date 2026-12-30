"use client"

import type { AccountSession, UpdateUser, User } from "@acme/shared/schemas"
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { useRouter } from "next/navigation"

import { markSignedOut } from "@/features/auth/signed-out"
import { api, apiData } from "@/lib/api"
import {
  ACCOUNT_DELETED_ROUTE,
  SIGNED_OUT_EVERYWHERE_ROUTE,
} from "@/lib/routes"

import { readSessions } from "../read"

/**
 * The account's own writes and its sessions (scope 01). The profile and the
 * password change the session envelope, so they refresh the route; ending
 * sessions changes the list, so it is invalidated; and the two that end this
 * browser's session — signing out everywhere, deleting the account — leave
 * by a full page load, as sign-out does, so nothing the ended session read
 * stays mounted.
 */

export const accountKeys = {
  all: ["account"] as const,
  sessions: () => [...accountKeys.all, "sessions"] as const,
}

export function sessionsOptions() {
  return queryOptions({
    queryKey: accountKeys.sessions(),
    queryFn: ({ signal }) => readSessions({ signal }),
  })
}

/** The live sessions, seeded with the page's server read. */
export function useSessions(initialData: AccountSession[]) {
  return useQuery({ ...sessionsOptions(), initialData })
}

function useInvalidateSessions() {
  const queryClient = useQueryClient()
  return () =>
    queryClient.invalidateQueries({ queryKey: accountKeys.sessions() })
}

/**
 * `DELETE /auth/sessions/:sessionId` — signs one other browser out; this one
 * and the rest keep working. A session that has already ended is `404`, and
 * the list is read again either way.
 */
export function useRevokeSession() {
  const invalidate = useInvalidateSessions()
  return useMutation({
    mutationFn: (sessionId: string) =>
      api<void>(`/auth/sessions/${sessionId}`, { method: "DELETE" }),
    onSettled: invalidate,
  })
}

/**
 * `DELETE /auth/sessions` — every session of the account ends within the
 * request, this browser's included, so it lands on sign-in, which says so.
 */
export function useSignOutEverywhere() {
  return useMutation({
    mutationFn: () => api<void>("/auth/sessions", { method: "DELETE" }),
    onSuccess: () => {
      // The card says why only when this mark agrees with `?left=`.
      markSignedOut("everywhere")
      window.location.assign(SIGNED_OUT_EVERYWHERE_ROUTE)
    },
  })
}

/** `PATCH /auth/me` with the name and the avatar; the envelope then shows them. */
export function useUpdateProfile() {
  const router = useRouter()
  return useMutation({
    mutationFn: (body: Pick<UpdateUser, "name" | "avatar_url">) =>
      apiData<User>("/auth/me", { method: "PATCH", body }),
    onSuccess: () => router.refresh(),
  })
}

/**
 * `PATCH /auth/me` with a new password and the current one. It ends every
 * other session, so the list is read again. A wrong current password is
 * `422` on its field, and ten of them lock the address out as ten failed
 * sign-ins do (`429`).
 */
export function useChangePassword() {
  const invalidate = useInvalidateSessions()
  return useMutation({
    mutationFn: (body: { password: string; current_password: string }) =>
      apiData<User>("/auth/me", { method: "PATCH", body }),
    onSuccess: invalidate,
    // The form says the lockout's wait itself.
    meta: { skipRateLimitToast: true },
  })
}

/**
 * `DELETE /auth/me` — `409` while the account owns a Workspace. Once it
 * answers, the account is gone and so is every session, so the browser
 * lands on sign-in, which says the account was deleted.
 */
export function useDeleteAccount() {
  return useMutation({
    mutationFn: () => api<void>("/auth/me", { method: "DELETE" }),
    onSuccess: () => {
      markSignedOut("deleted")
      window.location.assign(ACCOUNT_DELETED_ROUTE)
    },
  })
}
