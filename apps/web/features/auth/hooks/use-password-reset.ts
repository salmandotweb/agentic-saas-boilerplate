"use client"

import type {
  AuthSession,
  ConfirmPasswordReset,
  RequestPasswordReset,
} from "@acme/shared/schemas"
import { useMutation } from "@tanstack/react-query"

import { api, apiData } from "@/lib/api"

/**
 * `POST /auth/reset` — public, and `202` whether or not the address has an
 * account, so the page can never tell anyone which addresses exist.
 */
export function useRequestPasswordReset() {
  return useMutation({
    mutationFn: (body: RequestPasswordReset) =>
      api<void>("/auth/reset", { method: "POST", body }),
  })
}

/**
 * `POST /auth/reset/confirm` — sets the password, ends every existing session
 * and signs this browser in with a new one. Nothing client-side holds the old
 * session: the `(app)` layout the page lands on reads the new one.
 */
export function useConfirmPasswordReset() {
  return useMutation({
    mutationFn: (body: ConfirmPasswordReset) =>
      apiData<AuthSession>("/auth/reset/confirm", { method: "POST", body }),
  })
}
