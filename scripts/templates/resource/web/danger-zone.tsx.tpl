"use client"

import {
  DangerConfirm,
  DangerZone,
  DangerZoneRow,
} from "@/components/danger-zone"

/**
 * What a delete does, as the row and its dialog state it — only what the API
 * does. The row's title and the dialog's name the __human__, so the
 * sentence says "it" and fits two lines beside its button at every width.
 */
const DELETE_CONSEQUENCE =
  "Permanently deletes it for everyone. This can't be undone."

/**
 * A __human__'s danger zone, shown to `member` and above; the page leaves it
 * out below. A delete cannot be undone, so it asks for the name.
 */
export function __Pascal__DangerZone({
  name,
  remove,
  onDelete,
  onDismiss,
}: {
  name: string
  /** Where the delete stands: held while it lands, and its refusal. */
  remove: { pending: boolean; failure: string | null }
  onDelete: () => Promise<unknown>
  /** The dialog closed: forget the failure it showed. */
  onDismiss: () => void
}) {
  return (
    <DangerZone description="Deleting cannot be undone.">
      <DangerZoneRow
        title="Delete this __human__"
        consequence={DELETE_CONSEQUENCE}
        action={
          <DangerConfirm
            trigger="Delete __human__…"
            title={`Delete ${name}?`}
            consequence={DELETE_CONSEQUENCE}
            typedName={name}
            confirmLabel="Delete __human__"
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
