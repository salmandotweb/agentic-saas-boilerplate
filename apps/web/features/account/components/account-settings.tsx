"use client"

import type { Theme } from "@acme/shared/constants/enums"
import type { AccountSession, SessionEnvelope } from "@acme/shared/schemas"
import { useTheme } from "next-themes"
import { useMemo, useState, useSyncExternalStore } from "react"

import { problemDetail } from "@/features/auth/problem"
import { serverFieldErrors } from "@/features/auth/form-errors"
import { useSignOut } from "@/features/auth/hooks/use-sign-in"
import { useSavePreferences, useSwitchWorkspace } from "@/hooks/use-session"
import { isApiError } from "@/lib/api"
import { failureOf } from "@/lib/failure"
import { listState } from "@/lib/list-state"
import { toastFailure } from "@/lib/query-client"
import { SETTINGS_ROUTES } from "@/lib/routes"

import {
  passwordFailure,
  preferencesValues,
  profileFailure,
  profileValues,
  timeZoneOptions,
} from "../account-form"
import {
  useChangePassword,
  useDeleteAccount,
  useRevokeSession,
  useSessions,
  useSignOutEverywhere,
  useUpdateProfile,
} from "../hooks/use-account"
import { describeDevice } from "../device"
import { AccountDangerZone, type OwnedWorkspace } from "./account-danger-zone"
import { PasswordForm } from "./password-form"
import { PreferencesForm } from "./preferences-form"
import { ProfileForm } from "./profile-form"
import {
  type SessionSignedOut,
  SessionsList,
  type SessionsListState,
} from "./sessions-list"

/**
 * `/account` and `/account/security`'s containers: the only parts of the two
 * pages that read the API or write. The account and its preferences come
 * from the session envelope the page read, and a save refreshes it, so the
 * user chip and these forms show what was stored at once.
 */

type SessionUser = SessionEnvelope["user"]
type SessionPreferences = SessionEnvelope["preferences"]

/** The zone never changes under a page, so there is nothing to subscribe to. */
function subscribeToNothing(): () => void {
  return () => {}
}

/**
 * This browser's zone, once hydrated; `null` on the server and while
 * hydrating, which cannot know it — so the select's "this browser's" option
 * names its zone only when the name is true.
 */
function useBrowserZone(): string | null {
  return useSyncExternalStore(
    subscribeToNothing,
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    () => null
  )
}

export function ProfileSettings({ user }: { user: SessionUser }) {
  const update = useUpdateProfile()
  const [notice, setNotice] = useState<string | null>(null)
  const saved = profileValues(user)

  return (
    <ProfileForm
      // A refreshed envelope starts the form again from what was stored.
      key={`${saved.name}\n${saved.avatarUrl}`}
      saved={saved}
      email={user.email}
      status={update.isPending ? "saving" : "idle"}
      serverErrors={serverFieldErrors(update.error, ["name", "avatar_url"])}
      failure={profileFailure(update.error)}
      notice={notice}
      onSubmit={(patch) => {
        setNotice(null)
        update.mutate(patch, { onSuccess: () => setNotice("Saved.") })
      }}
    />
  )
}

export function PreferencesSettings({
  preferences,
}: {
  preferences: SessionPreferences
}) {
  const save = useSavePreferences()
  const { setTheme } = useTheme()
  const browserZone = useBrowserZone()
  const [notice, setNotice] = useState<string | null>(null)
  const saved = preferencesValues(preferences)
  const timeZones = useMemo(
    () =>
      timeZoneOptions(Intl.supportedValuesOf("timeZone"), preferences.timezone),
    [preferences.timezone]
  )

  return (
    <PreferencesForm
      key={`${saved.timezone}\n${saved.theme}`}
      saved={saved}
      timeZones={timeZones}
      browserZone={browserZone}
      status={save.isPending ? "saving" : "idle"}
      failure={save.error ? problemDetail(save.error) : null}
      notice={notice}
      onSubmit={(patch) => {
        setNotice(null)
        save.mutate(patch, {
          onSuccess: (stored) => {
            // This browser shows the stored theme now; another browser
            // applies it as its shell mounts at sign-in (`SessionProvider`).
            if (patch.theme) setTheme(stored.theme as Theme)
            setNotice("Saved.")
          },
        })
      }}
    />
  )
}

export function PasswordSettings({ id }: { id?: string }) {
  const change = useChangePassword()
  const [generation, setGeneration] = useState(0)
  const [notice, setNotice] = useState<string | null>(null)

  return (
    <PasswordForm
      // Once a change lands, both fields start empty again.
      key={generation}
      id={id}
      status={change.isPending ? "saving" : "idle"}
      serverErrors={serverFieldErrors(change.error, [
        "current_password",
        "password",
      ])}
      failure={passwordFailure(change.error)}
      notice={notice}
      onSubmit={(values) => {
        setNotice(null)
        change.mutate(values, {
          onSuccess: () => {
            setGeneration((current) => current + 1)
            change.reset()
            setNotice("Password changed. Other browsers are signed out.")
          },
        })
      }}
    />
  )
}

export function Sessions({
  initialSessions,
  timeZone,
  passwordHref,
}: {
  initialSessions: AccountSession[]
  timeZone: string | null
  passwordHref: string
}) {
  const sessions = useSessions(initialSessions)
  const revoke = useRevokeSession()
  const signOut = useSignOut()
  const everywhere = useSignOutEverywhere()
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [signedOut, setSignedOut] = useState<SessionSignedOut | null>(null)

  const status = listState(sessions)
  const state: SessionsListState =
    status === "failed"
      ? {
          status: "failed",
          failure: failureOf(sessions.error),
          retrying: sessions.isFetching,
        }
      : status === "loading"
        ? { status: "loading" }
        : { status: "ready", sessions: sessions.data ?? [] }

  return (
    <SessionsList
      state={state}
      timeZone={timeZone}
      passwordHref={passwordHref}
      actions={{
        revokingId: revoke.isPending ? (revoke.variables ?? null) : null,
        errors,
        signedOut,
        onRevoke: (session) => {
          const device = describeDevice(session.user_agent)
          setSignedOut(null)
          setErrors((current) => {
            const next = { ...current }
            delete next[session.id]
            return next
          })
          // The list is read again either way, so the row has gone by the
          // time either lands; the list says which browser it was. Each
          // call's own promise, not `mutate`'s callbacks, which fire for the
          // latest call alone: every sign-out's outcome is said.
          revoke.mutateAsync(session.id).then(
            () =>
              setSignedOut({
                sessionId: session.id,
                message: `Signed out ${device}.`,
              }),
            (error: unknown) =>
              isApiError(error, "not_found")
                ? setSignedOut({
                    sessionId: session.id,
                    message: `${device} was already signed out.`,
                  })
                : setErrors((current) => ({
                    ...current,
                    [session.id]: problemDetail(error),
                  }))
          )
        },
        onSignOutHere: () =>
          signOut.mutate(undefined, {
            onError: (error) =>
              toastFailure("Sign-out failed. You are still signed in.", error),
          }),
        signingOutHere: signOut.isPending || signOut.isSuccess,
        onSignOutEverywhere: () => everywhere.mutateAsync(),
        signingOutEverywhere: everywhere.isPending || everywhere.isSuccess,
        everywhereFailure: everywhere.error
          ? problemDetail(everywhere.error)
          : null,
        onEverywhereClosed: () => everywhere.reset(),
        onRetry: () => void sessions.refetch(),
      }}
    />
  )
}

export function AccountDanger({
  email,
  ownedWorkspaces,
  activeWorkspaceId,
}: {
  email: string
  ownedWorkspaces: readonly OwnedWorkspace[]
  activeWorkspaceId: string | null
}) {
  const remove = useDeleteAccount()
  // `/settings` is the active Workspace's, so "Switch and open settings"
  // moves to the Workspace first and lands on its settings rather than its
  // dashboard.
  const switchWorkspace = useSwitchWorkspace(SETTINGS_ROUTES.general)

  return (
    <AccountDangerZone
      email={email}
      ownedWorkspaces={ownedWorkspaces}
      activeWorkspaceId={activeWorkspaceId}
      openingWorkspaceId={
        switchWorkspace.isPending || switchWorkspace.isSuccess
          ? (switchWorkspace.variables ?? null)
          : null
      }
      onOpenWorkspace={(workspace) => switchWorkspace.mutate(workspace.id)}
      deleting={remove.isPending || remove.isSuccess}
      failure={remove.error ? problemDetail(remove.error) : null}
      onDelete={() => remove.mutateAsync()}
      onDismissFailure={() => remove.reset()}
    />
  )
}
