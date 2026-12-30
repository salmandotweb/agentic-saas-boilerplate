import type {
  __Pascal__,
  Create__Pascal__,
  Update__Pascal__,
} from "@acme/shared/schemas"

import {
  type FieldErrors,
  serverFieldErrors,
} from "@/features/auth/form-errors"
import { formFailure } from "@/features/auth/problem"

/** The fields a form edits: add one here as the __human__ grows a column. */
export type __Pascal__Field = "name"
export type __Pascal__Values = Record<__Pascal__Field, string>

const FIELDS: readonly __Pascal__Field[] = ["name"]

/** A __human__'s fields as its form edits them. */
export function __camel__Values(__camel__: __Pascal__): __Pascal__Values {
  return { name: __camel__.name }
}

/** The merge-patch a save sends: the fields that changed, trimmed. */
export function __camel__Patch(
  saved: __Pascal__Values,
  values: __Pascal__Values
): Update__Pascal__ {
  const patch: Update__Pascal__ = {}
  const name = values.name.trim()
  if (name !== saved.name) patch.name = name
  return patch
}

/** The `POST` body for a new __human__. */
export function create__Pascal__Body(values: __Pascal__Values): Create__Pascal__ {
  return { name: values.name.trim() }
}

/** The API's refusals under their field: a `422` names it. */
export function __camel__FieldErrors(
  error: unknown
): FieldErrors<__Pascal__Field> {
  return serverFieldErrors(error, FIELDS)
}

/** A refusal that belongs to no one field, said above the action. */
export function __camel__Failure(error: unknown): string | null {
  if (!error) return null
  if (Object.keys(__camel__FieldErrors(error)).length > 0) return null
  return formFailure(error, [])
}
