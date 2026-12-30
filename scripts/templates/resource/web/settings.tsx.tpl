"use client"

import type { __Pascal__ } from "@acme/shared/schemas"
import { useState } from "react"

import { problemDetail } from "@/features/auth/problem"
import { whoMay } from "@/lib/roles"

import {
  __camel__Failure,
  __camel__FieldErrors,
  __camel__Values,
} from "../__kebab__-form"
import {
  useDelete__Pascal__,
  useUpdate__Pascal__,
} from "../hooks/use-__kebabs__"
import { __Pascal__DangerZone } from "./__kebab__-danger-zone"
import { __Pascal__SettingsForm } from "./__kebab__-settings-form"

/**
 * A __human__'s page below its record, as a container: the name for
 * `member` and above, and the danger zone beside it — the floors the API
 * enforces, offered here and nowhere below them. The __human__ and whether
 * the caller may edit it come from the page's server read; every write
 * refreshes it.
 */
export function __Pascal__Settings({
  __camel__,
  canEdit,
}: {
  __camel__: __Pascal__
  /** Whether the caller's role in the __human__'s Workspace may write it. */
  canEdit: boolean
}) {
  const update = useUpdate__Pascal__(__camel__)
  const remove = useDelete__Pascal__(__camel__)
  const [notice, setNotice] = useState<string | null>(null)
  const saved = __camel__Values(__camel__)

  return (
    <div className="flex flex-col gap-10">
      <__Pascal__SettingsForm
        // A refreshed read starts the form again from what was stored.
        key={JSON.stringify(saved)}
        saved={saved}
        editable={canEdit}
        readOnlyReason={`${whoMay("edit__Pascals__", { sentenceStart: true })} can rename it.`}
        status={update.isPending ? "saving" : "idle"}
        serverErrors={__camel__FieldErrors(update.error)}
        failure={__camel__Failure(update.error)}
        notice={notice}
        onSubmit={(patch) => {
          setNotice(null)
          update.mutate(patch, { onSuccess: () => setNotice("Saved.") })
        }}
      />

      {canEdit ? (
        <__Pascal__DangerZone
          name={__camel__.name}
          remove={{
            pending: remove.isPending || remove.isSuccess,
            failure: remove.error ? problemDetail(remove.error) : null,
          }}
          onDelete={() => remove.mutateAsync()}
          onDismiss={() => remove.reset()}
        />
      ) : null}
    </div>
  )
}
