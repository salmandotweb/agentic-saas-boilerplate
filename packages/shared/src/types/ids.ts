/**
 * Identifiers: every entity id is a UUIDv7 stored in a `uuid` column and
 * rendered on the wire as `prefix_` + 26 lowercase Crockford base32
 * characters (the ULID alphabet), e.g. `proj_01j9xk3m4np6q7r8s9t0v1w2x3`
 * (ADR-004). Sorting ids sorts by creation time, so a list ordered by id is
 * ordered by age without a second index.
 *
 * Runs in browsers, Node and edge runtimes: no Node `crypto` import, only
 * `globalThis.crypto.getRandomValues`.
 */

/**
 * One prefix per entity with an id (the registry's Identifiers table). Add a
 * prefix here, and to the registry, in the change that adds the table. There
 * is no `mem`: a Member has no id of its own and is addressed by its `usr_`
 * id inside its Workspace.
 */
export const ID_PREFIXES = {
  user: "usr",
  session: "sess",
  identity: "ident",
  workspace: "ws",
  invitation: "inv",
  project: "proj",
  auditEvent: "evt",
  /** A Workspace service token's id; its secret is `acme_tok_…`, never this. */
  serviceToken: "key",
  aiGeneration: "gen",
  conversation: "conv",
  message: "msg",
} as const

export type IdPrefix = (typeof ID_PREFIXES)[keyof typeof ID_PREFIXES]

/**
 * Branding is the prefix itself: `Id<"proj">` is assignable to `string`, but a
 * `ws_` id is not assignable to `Id<"proj">`, so a swapped argument is a
 * compile error rather than a 404.
 */
export type Id<P extends string = IdPrefix> = `${P}_${string}`

/** Lowercase Crockford base32: digits and letters without i, l, o and u. */
const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz"
const ID_BODY_LENGTH = 26
const ID_BODY_PATTERN = /^[0-7][0-9a-hjkmnp-tv-z]{25}$/

const DECODE = new Map<string, number>()
for (let i = 0; i < ALPHABET.length; i++) {
  DECODE.set(ALPHABET[i]!, i)
}

/** Anchored pattern for one prefix, used by the Zod id schemas. */
export function idPattern(prefix: string): RegExp {
  return new RegExp(`^${prefix}_[0-7][0-9a-hjkmnp-tv-z]{25}$`)
}

export class InvalidIdError extends Error {
  constructor(
    message: string,
    public readonly value: string
  ) {
    super(message)
    this.name = "InvalidIdError"
  }
}

interface RandomSource {
  getRandomValues<T extends ArrayBufferView>(array: T): T
}

function randomBytes(length: number): Uint8Array {
  const source = (globalThis as unknown as { crypto?: RandomSource }).crypto
  if (!source) {
    throw new Error("Web Crypto is not available in this runtime")
  }
  const bytes = new Uint8Array(length)
  source.getRandomValues(bytes)
  return bytes
}

/**
 * Encodes bytes as Crockford base32, most significant bits first, padded with
 * leading zero bits so lexical order follows numeric order (as ULID does for
 * its 128 bits).
 */
export function encodeCrockford(bytes: Uint8Array): string {
  let value = 0n
  for (const byte of bytes) {
    value = (value << 8n) | BigInt(byte)
  }
  const length = Math.ceil((bytes.length * 8) / 5)
  const chars = new Array<string>(length)
  for (let i = length - 1; i >= 0; i--) {
    chars[i] = ALPHABET[Number(value & 31n)]!
    value >>= 5n
  }
  return chars.join("")
}

/** Inverse of `encodeCrockford`; `byteLength` is the expected size. */
export function decodeCrockford(text: string, byteLength: number): Uint8Array {
  const expectedLength = Math.ceil((byteLength * 8) / 5)
  if (text.length !== expectedLength) {
    throw new InvalidIdError(
      `expected ${expectedLength} base32 characters, got ${text.length}`,
      text
    )
  }
  let value = 0n
  for (const char of text) {
    const digit = DECODE.get(char)
    if (digit === undefined) {
      throw new InvalidIdError(`invalid base32 character "${char}"`, text)
    }
    value = (value << 5n) | BigInt(digit)
  }
  const bytes = new Uint8Array(byteLength)
  for (let i = byteLength - 1; i >= 0; i--) {
    bytes[i] = Number(value & 255n)
    value >>= 8n
  }
  if (value !== 0n) {
    throw new InvalidIdError("value does not fit in the expected size", text)
  }
  return bytes
}

/** 16 bytes of a UUIDv7: 48-bit ms timestamp, version 7, variant 10, random. */
export function uuidV7Bytes(now: number = Date.now()): Uint8Array {
  const bytes = randomBytes(16)
  const ms = BigInt(Math.max(0, Math.floor(now)))
  for (let i = 5; i >= 0; i--) {
    bytes[i] = Number((ms >> BigInt(8 * (5 - i))) & 255n)
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x70
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  return bytes
}

function bytesToUuid(bytes: Uint8Array): string {
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-")
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function uuidToBytes(uuid: string): Uint8Array {
  if (!UUID_PATTERN.test(uuid)) {
    throw new InvalidIdError("not a canonical uuid", uuid)
  }
  const hex = uuid.replaceAll("-", "").toLowerCase()
  const bytes = new Uint8Array(16)
  for (let i = 0; i < 16; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return bytes
}

/** A fresh UUIDv7 in canonical form (for `uuid` columns without a prefix). */
export function newUuid(now?: number): string {
  return bytesToUuid(uuidV7Bytes(now))
}

/** `prefix_` + 26 characters for a new UUIDv7. */
export function newId<P extends string>(prefix: P, now?: number): Id<P> {
  return `${prefix}_${encodeCrockford(uuidV7Bytes(now))}`
}

/** Renders a stored uuid as the wire id for `prefix`. */
export function uuidToId<P extends string>(uuid: string, prefix: P): Id<P> {
  return `${prefix}_${encodeCrockford(uuidToBytes(uuid))}`
}

export interface ParsedId<P extends string = string> {
  prefix: P
  /** Canonical uuid for the database. */
  uuid: string
  /** The 26-character body without the prefix. */
  body: string
}

/**
 * Validates a wire id and returns its parts. Throws `InvalidIdError` when the
 * prefix or the body is wrong, which a route maps to `validation_failed`.
 */
export function parseId<P extends string>(id: string, prefix: P): ParsedId<P> {
  if (typeof id !== "string") {
    throw new InvalidIdError("id must be a string", String(id))
  }
  const separator = id.lastIndexOf("_")
  if (separator === -1) {
    throw new InvalidIdError("id has no prefix", id)
  }
  const actualPrefix = id.slice(0, separator)
  const body = id.slice(separator + 1)
  if (actualPrefix !== prefix) {
    throw new InvalidIdError(`expected a ${prefix}_ id`, id)
  }
  if (body.length !== ID_BODY_LENGTH || !ID_BODY_PATTERN.test(body)) {
    throw new InvalidIdError("id body is not 26 base32 characters", id)
  }
  return { prefix, uuid: bytesToUuid(decodeCrockford(body, 16)), body }
}

/** `parseId` without throwing. */
export function isId<P extends string>(
  value: unknown,
  prefix: P
): value is Id<P> {
  if (typeof value !== "string") return false
  try {
    parseId(value, prefix)
    return true
  } catch {
    return false
  }
}

/** Database form of a wire id. */
export function idToUuid<P extends string>(id: string, prefix: P): string {
  return parseId(id, prefix).uuid
}

/** Milliseconds since the epoch encoded in the id (its creation time). */
export function idTimestamp(id: string): number {
  const separator = id.lastIndexOf("_")
  const bytes = decodeCrockford(id.slice(separator + 1), 16)
  let ms = 0n
  for (let i = 0; i < 6; i++) {
    ms = (ms << 8n) | BigInt(bytes[i]!)
  }
  return Number(ms)
}

/**
 * Short form for the UI: the prefix and the last six characters
 * (`proj_v1w2x3`). The only place ids are shortened.
 */
export function displayId(id: string, chars = 6): string {
  const separator = id.lastIndexOf("_")
  if (separator === -1) return id
  return `${id.slice(0, separator)}_${id.slice(-chars)}`
}
