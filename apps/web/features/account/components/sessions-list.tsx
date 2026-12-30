"use client"

import type { AccountSession } from "@acme/shared/schemas"
import { Badge } from "@acme/ui/components/badge"
import { Button, buttonVariants } from "@acme/ui/components/button"
import { EmptyState } from "@acme/ui/components/empty-state"
import { cn } from "@acme/ui/lib/utils"
import { MonitorIcon, ShieldCheckIcon, SmartphoneIcon } from "lucide-react"
import { type ReactNode, useEffect, useRef } from "react"

import { DangerConfirm } from "@/components/danger-zone"
import { PanelError } from "@/components/panel-error"
import { FieldMessage, SettingsSection } from "@/components/settings-section"
import { Timestamp, useTimestamp } from "@/components/timestamp"
import type { Failure } from "@/lib/failure"

import { describeDevice, isMobileDevice } from "../device"
import { SessionRowsSkeleton } from "./account-skeleton"

/** What signing out of every session does, said at the dialog. */
export const SIGN_OUT_EVERYWHERE_CONSEQUENCE =
  "Every browser, this one included, will be signed out. You'll need to sign in again."

export type SessionsListState =
  | { status: "loading" }
  | { status: "failed"; failure: Failure; retrying: boolean }
  | { status: "ready"; sessions: readonly AccountSession[] }

/** What the last sign-out of another browser did, for the list to say. */
export type SessionSignedOut = {
  /** The session that ended, whose row has left the list. */
  sessionId: string
  /** "Signed out Safari on iOS." */
  message: string
}

export type SessionsActions = {
  /**
   * The session whose sign-out is running. While one runs, every other
   * browser's Sign out waits for it, so one sign-out lands at a time and
   * each is said.
   */
  revokingId: string | null
  /** A row's last refusal, by session id. */
  errors: Readonly<Record<string, string>>
  /** Signs another browser out; this one and the rest keep working. */
  onRevoke: (session: AccountSession) => void
  /**
   * The last sign-out of another browser that landed: said in the list,
   * and focus moves on from the row that left. A new object each time.
   */
  signedOut?: SessionSignedOut | null
  /** Signs this browser out, as the account menu does. */
  onSignOutHere: () => void
  signingOutHere: boolean
  /** Resolves once every session has ended; rejects with `everywhereFailure`. */
  onSignOutEverywhere: () => Promise<unknown>
  signingOutEverywhere: boolean
  everywhereFailure: string | null
  onEverywhereClosed: () => void
  onRetry: () => void
}

/**
 * Account → Security → Sessions (scope 01): every browser signed in to the
 * account — its device and browser read from the user agent, the IP address
 * it signed in from, when it was last used — this one first and marked.
 * Each session is a stacked row, as the device lists of Linear and GitLab
 * are: the device, then a line of facts that wraps, the action at the right
 * (below the facts on a phone), so nothing scrolls sideways at 390px. Each
 * row signs its browser out, and the list says so and hands focus to the
 * next row; "Sign out everywhere" ends them all, this one included, behind
 * a confirmation that says so. The current session always lists, so the
 * list is never empty; the other browsers can be, and say so. Pure: every
 * write is a callback.
 */
export function SessionsList({
  state,
  timeZone,
  passwordHref,
  actions,
}: {
  state: SessionsListState
  /** `user_preferences.timezone`; null is this browser's own. */
  timeZone: string | null
  /** The password form's anchor, the empty list's way forward. */
  passwordHref: string
  actions: SessionsActions
}) {
  const sessions = state.status === "ready" ? state.sessions : []
  const current = sessions.filter((session) => session.current)
  const others = sessions.filter((session) => !session.current)
  const signedOut = actions.signedOut ?? null
  const listRef = useRef<HTMLUListElement>(null)
  const statusRef = useRef<HTMLParagraphElement>(null)
  // Where the row whose sign-out is running sat among the other browsers.
  const revokedAt = useRef(0)

  // The focused button leaves with its row: focus moves to the row that
  // took its place, else the one above, else the sentence saying it landed.
  useEffect(() => {
    if (!signedOut) return
    const remaining = [
      ...(listRef.current?.querySelectorAll<HTMLButtonElement>(
        "button[data-session-id]"
      ) ?? []),
    ].filter((button) => button.dataset.sessionId !== signedOut.sessionId)
    const next = remaining[Math.min(revokedAt.current, remaining.length - 1)]
    ;(next ?? statusRef.current)?.focus()
  }, [signedOut])

  function revoke(session: AccountSession) {
    revokedAt.current = Math.max(
      0,
      others.findIndex((other) => other.id === session.id)
    )
    actions.onRevoke(session)
  }

  return (
    <SettingsSection
      title="Sessions"
      description="Browsers signed in to your account."
      action={
        <DangerConfirm
          trigger="Sign out everywhere…"
          variant="outline"
          disabled={state.status !== "ready"}
          title="Sign out everywhere?"
          consequence={SIGN_OUT_EVERYWHERE_CONSEQUENCE}
          confirmLabel="Sign out everywhere"
          pendingLabel="Signing out…"
          pending={actions.signingOutEverywhere}
          failure={actions.everywhereFailure}
          onConfirm={actions.onSignOutEverywhere}
          onClose={actions.onEverywhereClosed}
        />
      }
      className="[&>div]:px-0"
    >
      {state.status === "loading" ? (
        <SessionsListSkeleton />
      ) : state.status === "failed" ? (
        <div className="p-5">
          <PanelError
            what="Your sessions"
            failure={state.failure}
            retrying={state.retrying}
            onRetry={actions.onRetry}
          />
        </div>
      ) : (
        <>
          <p
            ref={statusRef}
            role="status"
            tabIndex={-1}
            className={cn(
              "type-body text-muted-foreground",
              signedOut ? "border-b border-border px-5 py-3" : "sr-only"
            )}
          >
            {signedOut?.message}
          </p>
          <ul
            ref={listRef}
            aria-label="Signed-in browsers"
            className="divide-y divide-border"
          >
            {[...current, ...others].map((session) => (
              <SessionRow
                key={session.id}
                session={session}
                timeZone={timeZone}
                actions={actions}
                onRevoke={revoke}
              />
            ))}
          </ul>
          {others.length === 0 ? (
            <div className="border-t border-border p-5">
              <EmptyState
                icon={<ShieldCheckIcon aria-hidden />}
                title="No other sessions"
                description="Only this browser is signed in."
                action={
                  <a
                    href={passwordHref}
                    className={buttonVariants({ variant: "link", size: "sm" })}
                  >
                    Change your password
                  </a>
                }
              />
            </div>
          ) : null}
        </>
      )}
    </SettingsSection>
  )
}

function SessionRow({
  session,
  timeZone,
  actions,
  onRevoke,
}: {
  session: AccountSession
  timeZone: string | null
  actions: SessionsActions
  onRevoke: (session: AccountSession) => void
}) {
  const device = describeDevice(session.user_agent)
  // The button's name says the sign-in time as the row shows it, in its zone.
  const signedIn = useTimestamp(session.created_at, {
    timeZone,
    precision: "minute",
  })
  const Icon = isMobileDevice(session.user_agent) ? SmartphoneIcon : MonitorIcon
  const busy = session.current
    ? actions.signingOutHere
    : actions.revokingId === session.id
  // Another browser's sign-out is running: this one waits for it.
  const waiting = !session.current && actions.revokingId !== null && !busy
  const error = actions.errors[session.id]

  return (
    <li
      aria-busy={busy}
      data-current={session.current || undefined}
      className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground">
          <Icon aria-hidden className="size-4" />
        </span>
        <div className="flex min-w-0 flex-col gap-1.5">
          <p className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-foreground">
              {device}
            </span>
            {session.current ? (
              <Badge variant="mono">This browser</Badge>
            ) : null}
          </p>
          <dl className="flex flex-wrap gap-x-5 gap-y-1">
            <SessionFact label="IP address">
              <span className="type-code break-all">{session.ip ?? "—"}</span>
            </SessionFact>
            <SessionFact label="Last active">
              {session.current ? (
                "Now"
              ) : (
                <Timestamp
                  iso={session.last_seen_at}
                  timeZone={timeZone}
                  precision="minute"
                />
              )}
            </SessionFact>
            <SessionFact label="Signed in">
              <Timestamp
                iso={session.created_at}
                timeZone={timeZone}
                precision="minute"
              />
            </SessionFact>
          </dl>
          {error ? <FieldMessage error>{error}</FieldMessage> : null}
        </div>
      </div>
      <div className="shrink-0 pl-11 sm:pl-0">
        <Button
          // Another browser's: where focus goes once a sign-out lands.
          data-session-id={session.current ? undefined : session.id}
          variant="outline"
          size="sm"
          disabled={busy || waiting}
          aria-label={
            session.current
              ? undefined
              : `Sign out ${device}, signed in ${signedIn.shown}`
          }
          onClick={() =>
            session.current ? actions.onSignOutHere() : onRevoke(session)
          }
        >
          {busy
            ? "Signing out…"
            : session.current
              ? "Sign out here"
              : "Sign out"}
        </Button>
      </div>
    </li>
  )
}

/** One fact on a session's line: its mono label, then the value. */
function SessionFact({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
      <dt className="type-label text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-xs text-muted-foreground">{children}</dd>
    </div>
  )
}

/** The list at its final size while it loads: two rows. */
export function SessionsListSkeleton() {
  return (
    <div aria-busy="true">
      <span role="status" className="sr-only">
        Loading
      </span>
      <SessionRowsSkeleton />
    </div>
  )
}
