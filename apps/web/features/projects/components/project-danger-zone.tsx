"use client"

import type { PlanLimitReached } from "@acme/shared/types/problem"

import {
  DangerConfirm,
  DangerZone,
  DangerZoneRow,
} from "@/components/danger-zone"
import { PlanLimitNotice } from "@/components/plan-limit-notice"

/**
 * Each action's consequence, as the row and its dialog state it — only what
 * the API does: an archived Project is read-only and leaves the list,
 * restoring is plan-limited, and a delete takes the Project for good. The
 * row's title and the dialog's name the Project, so each sentence says "it"
 * and fits two lines beside its button at every width.
 */
export const PROJECT_CONSEQUENCES = {
  archive: "Hides it from the list and makes it read-only. Nothing is deleted.",
  restore: "Brings it back to the list. It counts toward your plan's limit.",
  delete: "Permanently deletes it for everyone. This can't be undone.",
} as const

/** What a restore does when the refusal was `403 plan_limit_reached`. */
const RESTORE_REMEDY =
  "Archive another project to free a slot, then restore this one."

/** Where one danger-zone write stands. */
export type DangerWrite = {
  pending: boolean
  /** The refusal's sentence, or null. */
  failure: string | null
  /** Set when the refusal was `403 plan_limit_reached` (a restore). */
  planLimit?: PlanLimitReached | null
}

/**
 * Restoring an archived Project behind its confirmation: the danger zone's
 * row and the archived banner above every tab of the Project both offer it.
 * A restore past the plan's limit names the limit in its own notice, which
 * carries its own alert; any other refusal is the API's sentence.
 */
export function RestoreProjectConfirm({
  name,
  write,
  onRestore,
  onDismiss,
}: {
  name: string
  write: DangerWrite
  onRestore: () => Promise<unknown>
  onDismiss: () => void
}) {
  return (
    <DangerConfirm
      trigger="Restore project…"
      variant="outline"
      title={`Restore ${name}?`}
      consequence={PROJECT_CONSEQUENCES.restore}
      confirmLabel="Restore project"
      pendingLabel="Restoring…"
      pending={write.pending}
      failure={write.failure}
      notice={
        write.planLimit ? (
          <PlanLimitNotice limit={write.planLimit} remedy={RESTORE_REMEDY} />
        ) : null
      }
      onConfirm={onRestore}
      onClose={onDismiss}
    />
  )
}

/**
 * A Project's danger zone (scope 03), shown to `admin` and above
 * (`project:manage`); the page leaves it out below. Archive and restore can
 * be undone, so they confirm without a typed name; delete cannot, so it asks
 * for the name.
 */
export function ProjectDangerZone({
  name,
  archived,
  archive,
  remove,
  onArchive,
  onRestore,
  onDelete,
  onDismiss,
}: {
  name: string
  archived: boolean
  archive: DangerWrite
  remove: DangerWrite
  onArchive: () => Promise<unknown>
  onRestore: () => Promise<unknown>
  onDelete: () => Promise<unknown>
  /** A dialog closed: forget the failure it showed. */
  onDismiss: () => void
}) {
  return (
    <DangerZone description="Archiving can be undone; deleting cannot.">
      {archived ? (
        <DangerZoneRow
          title="Restore this project"
          consequence={PROJECT_CONSEQUENCES.restore}
          action={
            <RestoreProjectConfirm
              name={name}
              write={archive}
              onRestore={onRestore}
              onDismiss={onDismiss}
            />
          }
        />
      ) : (
        <DangerZoneRow
          title="Archive this project"
          consequence={PROJECT_CONSEQUENCES.archive}
          action={
            <DangerConfirm
              trigger="Archive project…"
              variant="outline"
              title={`Archive ${name}?`}
              consequence={PROJECT_CONSEQUENCES.archive}
              confirmLabel="Archive project"
              pendingLabel="Archiving…"
              pending={archive.pending}
              failure={archive.failure}
              onConfirm={onArchive}
              onClose={onDismiss}
            />
          }
        />
      )}
      <DangerZoneRow
        title="Delete this project"
        consequence={PROJECT_CONSEQUENCES.delete}
        action={
          <DangerConfirm
            trigger="Delete project…"
            title={`Delete ${name}?`}
            consequence={PROJECT_CONSEQUENCES.delete}
            typedName={name}
            confirmLabel="Delete project"
            pendingLabel="Deleting…"
            pending={remove.pending}
            failure={remove.failure}
            onConfirm={onDelete}
            onClose={onDismiss}
          />
        }
      />
    </DangerZone>
  )
}
