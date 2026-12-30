"use client"

import { Button, buttonVariants } from "@acme/ui/components/button"
import Link from "next/link"

import {
  DangerConfirm,
  DangerZone,
  DangerZoneRow,
} from "@/components/danger-zone"
import { FieldMessage } from "@/components/settings-section"
import { SETTINGS_ROUTES } from "@/lib/routes"

/**
 * What deleting the account does, said on the row and again at the dialog:
 * what is erased, and what stays — the name in the history of each
 * Workspace the account worked in, as the Members page's removal says of
 * someone else (`users` keeps the name; scope 01).
 */
export const ACCOUNT_DELETION_CONSEQUENCE =
  "Erases your email, avatar and password. Your name stays in the history of workspaces you worked in."

/** A Workspace the account owns, as the session envelope lists it. */
export type OwnedWorkspace = { id: string; name: string }

/**
 * Why the account cannot be deleted yet: it owns Workspaces, and a Workspace
 * is never left without its owner (scope 02, 11). The API says the same,
 * `409`, if this reads stale. The Workspaces are listed under it by name,
 * each with its way to its settings — so the sentence never says "this
 * workspace": the page is the account's, and the one owned is often not the
 * one the reader is in.
 */
export function ownsWorkspacesReason(owned: number): string {
  return owned === 1
    ? "You own a workspace. Transfer or delete it first."
    : "You own these workspaces. Transfer or delete each one first."
}

/**
 * Account → Security → the danger zone (scope 01, 13): deleting the account,
 * behind the account's own email address typed out and the consequence
 * stated twice. While the account owns a Workspace the row says so, lists
 * each one with the way to its settings — a link for the active Workspace,
 * and for another "Switch and open settings", which says it moves the whole
 * shell there, since `/settings` is always the active one's (ADR-006) —
 * and leaves the action disabled; the API's `409`
 * lands in the dialog if that changed since the page read the session.
 * Pure: the delete and the switch are callbacks.
 */
export function AccountDangerZone({
  email,
  ownedWorkspaces,
  activeWorkspaceId = null,
  openingWorkspaceId = null,
  onOpenWorkspace,
  deleting,
  failure,
  onDelete,
  onDismissFailure,
}: {
  email: string
  /** The Workspaces the account owns, from the envelope. */
  ownedWorkspaces: readonly OwnedWorkspace[]
  /** The Workspace `/settings` opens on (`activeWorkspace()`). */
  activeWorkspaceId?: string | null
  /** The Workspace being switched to, on the way to its settings. */
  openingWorkspaceId?: string | null
  /** Switches to another owned Workspace and opens its settings. */
  onOpenWorkspace?: (workspace: OwnedWorkspace) => void
  deleting: boolean
  failure: string | null
  onDelete: () => Promise<unknown>
  onDismissFailure?: () => void
}) {
  const blocked = ownedWorkspaces.length > 0

  return (
    <DangerZone>
      <DangerZoneRow
        title="Delete your account"
        consequence={ACCOUNT_DELETION_CONSEQUENCE}
        action={
          <DangerConfirm
            trigger="Delete account…"
            disabled={blocked}
            title="Delete your account for good?"
            consequence={ACCOUNT_DELETION_CONSEQUENCE}
            typedName={email}
            confirmLabel="Delete account"
            pendingLabel="Deleting…"
            pending={deleting}
            failure={failure}
            onConfirm={onDelete}
            onClose={onDismissFailure}
          />
        }
      >
        {blocked ? (
          <div className="flex flex-col gap-2 pt-1">
            <FieldMessage>
              {ownsWorkspacesReason(ownedWorkspaces.length)}
            </FieldMessage>
            <ul aria-label="Workspaces you own" className="flex flex-col gap-1">
              {ownedWorkspaces.map((workspace) => (
                <li
                  key={workspace.id}
                  className="flex flex-wrap items-center gap-x-3"
                >
                  <span className="text-sm font-medium text-foreground">
                    {workspace.name}
                  </span>
                  {workspace.id === activeWorkspaceId ? (
                    <Link
                      href={SETTINGS_ROUTES.general}
                      aria-label={`Open settings for ${workspace.name}`}
                      className={buttonVariants({
                        variant: "link",
                        size: "sm",
                      })}
                    >
                      Open settings
                    </Link>
                  ) : (
                    <Button
                      variant="link"
                      size="sm"
                      disabled={openingWorkspaceId !== null}
                      aria-label={`Switch to ${workspace.name} and open its settings`}
                      onClick={() => onOpenWorkspace?.(workspace)}
                    >
                      {openingWorkspaceId === workspace.id
                        ? "Switching…"
                        : "Switch and open settings"}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </DangerZoneRow>
    </DangerZone>
  )
}
