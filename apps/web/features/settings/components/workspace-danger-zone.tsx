"use client"

import type { Member } from "@acme/shared/schemas"
import { Badge } from "@acme/ui/components/badge"
import { buttonVariants } from "@acme/ui/components/button"
import { Label } from "@acme/ui/components/label"
import { RadioGroup, RadioGroupItem } from "@acme/ui/components/radio-group"
import Link from "next/link"
import { useId, useState } from "react"

import {
  DangerConfirm,
  DangerZone,
  DangerZoneRow,
} from "@/components/danger-zone"
import { humanizeState } from "@/components/formatters"
import { FieldMessage } from "@/components/settings-section"
import { SETTINGS_ROUTES } from "@/lib/routes"

/**
 * What deleting a Workspace does, on its row: a hard delete that cascades,
 * for everyone in it. Short enough for two lines beside the
 * button at 768px.
 */
export const WORKSPACE_DELETE_ROW =
  "Permanently delete it and everything in it, for every member."

/**
 * The same consequence where the decision is made, naming what goes: its
 * history is the audit log, which the delete takes with it (scope 02).
 */
export const WORKSPACE_DELETE_CONSEQUENCE =
  "Its projects, members and history are deleted for everyone. This can't be undone."

/** What a transfer does, on its row before anyone is chosen (scope 02). */
export const TRANSFER_ROW =
  "Hand the workspace to another member. You become an admin."

/**
 * What a transfer does, in the dialog (scope 02): the Member chosen becomes
 * the one `owner` and the owner handing it over an `admin`, which only the
 * new owner can reverse. Until someone is picked it says to pick.
 */
export function transferConsequence(newOwner: string | null): string {
  return newOwner === null
    ? "Choose the new owner below. You become an admin."
    : `${newOwner} becomes the owner and you become an admin. You can't undo this yourself.`
}

/** Why a Member who is not the owner has both rows disabled, said once. */
export const OWNER_ONLY =
  "Only the owner can transfer or delete this workspace."

/** A Member the Workspace can be handed to, as the picker lists them. */
export type TransferCandidate = Pick<
  Member,
  "user_id" | "name" | "email" | "role"
>

/**
 * Who the owner may hand the Workspace to: every other Member, in the order
 * they joined. The owner's own row is the one left out.
 */
export function transferCandidates(
  members: readonly Member[],
  ownerId: string
): TransferCandidate[] {
  return members.filter(
    (member) => member.user_id !== ownerId && member.role !== "owner"
  )
}

/** The transfer row's state and its one write. */
export type WorkspaceTransfer = {
  /** The caller is the `owner` (`ROLE_FLOOR.transferWorkspace`). */
  allowed: boolean
  /** `transferCandidates()`: empty for a solo owner, and below the owner. */
  candidates: readonly TransferCandidate[]
  pending: boolean
  /** Why the last transfer failed: the API's sentence, kept in the dialog. */
  failure: string | null
  /** The new owner's name once a transfer went through, said on the row. */
  transferredTo: string | null
  /** Resolves once transferred; rejects with `failure` set. */
  onTransfer: (newOwner: TransferCandidate) => Promise<unknown>
  onDismissFailure?: () => void
}

/**
 * The Workspace's danger zone (scope 02), both rows the `owner`'s alone
 * (architecture 02) and each behind the Workspace's name typed out and its
 * consequence. Transferring ownership comes first: the owner picks another
 * Member, who becomes the owner while the caller becomes an admin, in one
 * step the audit log records twice. Deleting is a hard delete that
 * cascades, the audit log included (ADR-009). Every Member sees both rows; only the owner sees
 * them enabled, and anyone else reads who can once, in the zone's intro.
 */
export function WorkspaceDangerZone({
  workspaceName,
  transfer,
  canDelete,
  deleting,
  failure,
  onDelete,
  onDismissFailure,
}: {
  workspaceName: string
  transfer: WorkspaceTransfer
  /** The caller is the `owner`. */
  canDelete: boolean
  deleting: boolean
  failure: string | null
  onDelete: () => Promise<unknown>
  onDismissFailure?: () => void
}) {
  // Anyone but the owner has both rows disabled for the one reason, said in
  // the intro rather than under each row.
  const ownerOnly = !canDelete && !transfer.allowed

  return (
    <DangerZone
      description={
        ownerOnly
          ? OWNER_ONLY
          : "Changes here affect everyone in this workspace."
      }
    >
      <TransferRow
        workspaceName={workspaceName}
        transfer={transfer}
        reasonShown={ownerOnly}
      />
      <DangerZoneRow
        title="Delete this workspace"
        consequence={WORKSPACE_DELETE_ROW}
        action={
          <DangerConfirm
            trigger="Delete workspace…"
            disabled={!canDelete}
            title={`Delete ${workspaceName}?`}
            consequence={WORKSPACE_DELETE_CONSEQUENCE}
            typedName={workspaceName}
            confirmLabel="Delete workspace"
            pendingLabel="Deleting…"
            pending={deleting}
            failure={failure}
            onConfirm={onDelete}
            onClose={onDismissFailure}
          />
        }
      >
        {canDelete || ownerOnly ? null : (
          <FieldMessage>Only the owner can delete it.</FieldMessage>
        )}
      </DangerZoneRow>
    </DangerZone>
  )
}

/**
 * "Transfer ownership": the new owner is chosen in the dialog, from the
 * other Members, and the Workspace's name typed before the action is
 * offered (scope 02). A solo owner has nobody to hand it to, so the row says
 * so, with the way to invite someone.
 */
function TransferRow({
  workspaceName,
  transfer,
  reasonShown,
}: {
  workspaceName: string
  transfer: WorkspaceTransfer
  /** The zone's intro already says only the owner can. */
  reasonShown: boolean
}) {
  const [chosenId, setChosenId] = useState<string | null>(null)
  const chosen =
    transfer.candidates.find((candidate) => candidate.user_id === chosenId) ??
    null
  const nobody = transfer.allowed && transfer.candidates.length === 0

  return (
    <DangerZoneRow
      title="Transfer ownership"
      consequence={TRANSFER_ROW}
      action={
        <DangerConfirm
          trigger="Transfer ownership…"
          disabled={!transfer.allowed || nobody}
          title={`Transfer ${workspaceName}?`}
          consequence={transferConsequence(chosen?.name ?? null)}
          typedName={workspaceName}
          ready={chosen !== null}
          confirmLabel="Transfer ownership"
          pendingLabel="Transferring…"
          pending={transfer.pending}
          failure={transfer.failure}
          onConfirm={() =>
            chosen ? transfer.onTransfer(chosen) : Promise.resolve()
          }
          onClose={() => {
            setChosenId(null)
            transfer.onDismissFailure?.()
          }}
        >
          <NewOwnerPicker
            candidates={transfer.candidates}
            value={chosenId}
            disabled={transfer.pending}
            onChange={setChosenId}
          />
        </DangerConfirm>
      }
    >
      {transfer.transferredTo ? (
        <p role="status" className="type-body text-muted-foreground">
          {transfer.transferredTo} now owns this workspace. You are an admin.
        </p>
      ) : !transfer.allowed ? (
        reasonShown ? null : (
          <FieldMessage>Only the owner can transfer it.</FieldMessage>
        )
      ) : nobody ? (
        <div className="flex flex-col items-start gap-1">
          <FieldMessage>Nobody else is in this workspace yet.</FieldMessage>
          <Link
            href={SETTINGS_ROUTES.members}
            className={buttonVariants({
              variant: "link",
              size: "sm",
              className: "h-auto px-0",
            })}
          >
            Invite people
          </Link>
        </div>
      ) : null}
    </DangerZoneRow>
  )
}

/**
 * The other Members as one radio each, named by its whole row — name,
 * address and the role they hold now — in a list that scrolls past a
 * handful, so a long team never pushes the typed name off the dialog.
 */
function NewOwnerPicker({
  candidates,
  value,
  disabled,
  onChange,
}: {
  candidates: readonly TransferCandidate[]
  value: string | null
  disabled: boolean
  onChange: (userId: string) => void
}) {
  const labelId = useId()

  return (
    <div className="flex flex-col gap-2">
      <p id={labelId} className="text-sm font-medium text-foreground">
        New owner
      </p>
      <RadioGroup
        aria-labelledby={labelId}
        value={value ?? ""}
        disabled={disabled}
        onValueChange={(next) => {
          if (typeof next === "string" && next) onChange(next)
        }}
        className="max-h-60 gap-0 divide-y divide-border overflow-y-auto rounded-lg border border-border"
      >
        {candidates.map((candidate) => (
          <Label
            key={candidate.user_id}
            className="cursor-pointer gap-3 px-3 py-2.5 leading-normal font-normal"
          >
            <RadioGroupItem value={candidate.user_id} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-sm text-foreground">
                {candidate.name}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {candidate.email}
              </span>
            </span>
            <Badge variant="mono">{humanizeState(candidate.role)}</Badge>
          </Label>
        ))}
      </RadioGroup>
    </div>
  )
}
