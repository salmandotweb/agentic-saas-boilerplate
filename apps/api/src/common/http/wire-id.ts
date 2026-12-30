import { type Id, uuidToId } from "@acme/shared/types/ids"

/**
 * The UUID a column stores, as the wire renders it: `prefix_` and 26 Crockford
 * base32 characters (ADR-004). Response mappers call these and nothing else
 * encodes an id, so every id a response carries is prefixed.
 */
export function wireId<P extends string>(prefix: P, uuid: string): Id<P> {
  return uuidToId(uuid, prefix)
}

/** `wireId` for a nullable column. */
export function wireIdOrNull<P extends string>(
  prefix: P,
  uuid: string | null
): Id<P> | null {
  return uuid === null ? null : uuidToId(uuid, prefix)
}
