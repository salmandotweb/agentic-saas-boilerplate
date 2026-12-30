"use client"

import type { VerifyEmail } from "@acme/shared/schemas"
import { useMutation } from "@tanstack/react-query"

import { api } from "@/lib/api"

/**
 * `POST /auth/verify` — public; the emailed token is the proof. A token that
 * is unknown, used or expired answers `404`, which the page shows as a link
 * that no longer works rather than as an error.
 */
export function useVerifyEmail() {
  return useMutation({
    mutationFn: (body: VerifyEmail) =>
      api<void>("/auth/verify", { method: "POST", body }),
  })
}

/**
 * `POST /auth/verify/resend` — needs a session; `202` whether or not a mail
 * goes, because an account already verified is sent nothing. On `/verify` a
 * `401` is an answer (sign in first), so it opts out of the app-wide redirect
 * to `/sign-in`; in the shell's notice a `401` means the session ended, and
 * the redirect is right.
 */
export function useResendVerification({
  signedOutIsAnAnswer = true,
}: { signedOutIsAnAnswer?: boolean } = {}) {
  return useMutation({
    mutationFn: () => api<void>("/auth/verify/resend", { method: "POST" }),
    meta: { skipAuthRedirect: signedOutIsAnAnswer },
  })
}
