"use client"

import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"

import { AUTH_ROUTES, HOME_ROUTE } from "@/lib/routes"

import {
  useConfirmPasswordReset,
  useRequestPasswordReset,
} from "../hooks/use-password-reset"
import { fieldError, formFailure, isDeadLink } from "../problem"
import { NewPasswordForm } from "./new-password-form"
import { RequestResetForm } from "./request-reset-form"

type ResetPasswordProps = {
  token: string | null
}

/**
 * `/reset`: with a token, choose a new password; without one — or once the
 * link turns out to be dead — ask for a new link. A successful reset signed
 * this browser in, so it goes straight to the dashboard. The dead link's
 * reason is said until a new link is asked for; "Use a different email"
 * after that returns to the form without it.
 */
export function ResetPassword({ token }: ResetPasswordProps) {
  const router = useRouter()
  const request = useRequestPasswordReset()
  const confirm = useConfirmPasswordReset()
  const linkDead = confirm.isError && isDeadLink(confirm.error)
  // The confirm's error stays, since the token does: this is what moves on.
  const [asked, setAsked] = useState(false)

  useEffect(() => {
    if (!confirm.isSuccess) return
    // A new session: the shell renders from it, never from one cached before.
    router.replace(HOME_ROUTE)
    router.refresh()
  }, [confirm.isSuccess, router])

  if (token && !linkDead) {
    return (
      <NewPasswordForm
        status={confirm.isPending || confirm.isSuccess ? "saving" : "idle"}
        passwordError={fieldError(confirm.error, "password")}
        failure={formFailure(confirm.error, ["password"])}
        onSubmit={(password) => confirm.mutate({ token, password })}
      />
    )
  }

  return (
    <RequestResetForm
      expired={linkDead && !asked}
      status={
        request.isPending ? "sending" : request.isSuccess ? "sent" : "idle"
      }
      emailError={fieldError(request.error, "email")}
      failure={formFailure(request.error, ["email"])}
      sentTo={request.variables?.email ?? null}
      signInHref={AUTH_ROUTES.signIn}
      onSubmit={(email) => {
        setAsked(true)
        request.mutate({ email })
      }}
      onStartOver={() => request.reset()}
    />
  )
}
