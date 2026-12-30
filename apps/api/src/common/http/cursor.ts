import { createHmac, timingSafeEqual } from "node:crypto"

import { Injectable, Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import type { Env } from "../../config/env.js"
import type { Keyset } from "../../database/keyset.js"
import { appKeys } from "../crypto/app-keys.js"
import { Problems } from "../problems/problem.exception.js"

/**
 * Keyset pagination's cursors (architecture 04 § Pagination).
 *
 * A cursor is the position of the last row of a page — its sort key values,
 * the id always last — and it is **opaque and signed**: base64url JSON plus
 * an HMAC-SHA256 over the JSON and the query that produced it. The scope is
 * signed, not carried, so a cursor from one list, one filter or one Workspace
 * fails verification anywhere else, and a client cannot edit a position into
 * another Workspace's keyspace. Any failure is `422 validation_failed` on
 * `cursor`: the client sent something this query did not issue.
 *
 * The signing key is derived (HKDF-SHA256, `info` below) from each entry of
 * `APP_ENCRYPTION_KEY`, the app key: the first signs, every listed key
 * verifies, which is what lets the key rotate. Outside production an unset
 * key falls back to a published development key and says so at boot;
 * production refuses to boot without one (`config/env.ts`).
 */

/** One sort-key value: a timestamp as text, an id, a name, a number. */
export type CursorValue = string | number
export type CursorPosition = readonly CursorValue[]

/**
 * What a cursor belongs to: the list, the Workspace (or User) it reads, and
 * every filter that shapes it. Changing any of them starts a new page.
 */
export type CursorScope = readonly (string | number | boolean | null)[]

/** `?cursor=` and `?limit=`, as `pageQuerySchema` parsed them. */
export interface PageRequest {
  cursor?: string | undefined
  limit: number
}

/** A page of domain objects before the controller maps them to the wire. */
export interface Paged<T> {
  items: T[]
  nextCursor: string | null
  /** Only where it is cheap to count (architecture 04 § Pagination). */
  totalCount?: number
}

const VERSION = 1
const HKDF_INFO = "acme:cursor:v1"
/** Published on purpose: it signs nothing outside a developer's machine. */
const DEVELOPMENT_KEY_MATERIAL = "acme-development-cursor-key"
const MAC_BYTES = 16

export class InvalidCursorError extends Error {
  constructor() {
    super("cursor failed verification")
    this.name = "InvalidCursorError"
  }
}

/**
 * The HMAC keys `APP_ENCRYPTION_KEY` yields for cursors, signing key first
 * (`appKeys`, under the cursor's own `info`).
 */
export function cursorKeys(appEncryptionKey: string | undefined): Buffer[] {
  return appKeys(appEncryptionKey, {
    info: HKDF_INFO,
    development: DEVELOPMENT_KEY_MATERIAL,
  })
}

function mac(key: Buffer, scope: CursorScope, payload: string): Buffer {
  return createHmac("sha256", key)
    .update(JSON.stringify(scope))
    .update("\n")
    .update(payload)
    .digest()
    .subarray(0, MAC_BYTES)
}

/** Signs `position` for `scope` with the first key. */
export function encodeCursor(
  keys: readonly Buffer[],
  scope: CursorScope,
  position: CursorPosition
): string {
  const payload = Buffer.from(
    JSON.stringify({ v: VERSION, p: position }),
    "utf8"
  ).toString("base64url")
  return `${payload}.${mac(keys[0]!, scope, payload).toString("base64url")}`
}

/** The position a cursor carries, or `InvalidCursorError`. */
export function decodeCursor(
  keys: readonly Buffer[],
  scope: CursorScope,
  cursor: string
): CursorPosition {
  const [payload, signature, extra] = cursor.split(".")
  if (!payload || !signature || extra !== undefined) {
    throw new InvalidCursorError()
  }
  const given = Buffer.from(signature, "base64url")
  const verified = keys.some((key) => {
    const expected = mac(key, scope, payload)
    return given.length === expected.length && timingSafeEqual(given, expected)
  })
  if (!verified) throw new InvalidCursorError()

  let decoded: unknown
  try {
    decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))
  } catch {
    throw new InvalidCursorError()
  }
  const body = decoded as { v?: unknown; p?: unknown }
  if (
    body.v !== VERSION ||
    !Array.isArray(body.p) ||
    body.p.some(
      (value) => typeof value !== "string" && typeof value !== "number"
    )
  ) {
    throw new InvalidCursorError()
  }
  return body.p as CursorValue[]
}

/**
 * Issues and reads cursors for every list, with the app key. Global
 * (`CursorModule`), because the services that page are loaded by the worker
 * too.
 */
@Injectable()
export class CursorCodec {
  private readonly logger = new Logger(CursorCodec.name)
  private readonly keys: Buffer[]

  constructor(config: ConfigService<Env, true>) {
    const appKey = config.get("APP_ENCRYPTION_KEY", { infer: true })
    if (!appKey) {
      this.logger.warn(
        "APP_ENCRYPTION_KEY is unset: signing cursors with the published development key"
      )
    }
    this.keys = cursorKeys(appKey)
  }

  /** Where a page starts: the decoded `?cursor=`, and one row past the limit. */
  keyset(scope: CursorScope, page: PageRequest): Keyset {
    if (page.cursor === undefined)
      return { after: undefined, take: page.limit + 1 }
    try {
      return {
        after: decodeCursor(this.keys, scope, page.cursor),
        take: page.limit + 1,
      }
    } catch (error) {
      if (!(error instanceof InvalidCursorError)) throw error
      throw Problems.validation([
        {
          path: "cursor",
          message:
            "This cursor is not valid for this list. Start again from the first page.",
          code: "invalid_cursor",
        },
      ])
    }
  }

  /**
   * Cuts the `take` rows a repository returned down to the page, and signs
   * the next page's cursor from the last row kept when there were more.
   */
  page<Row>(
    rows: readonly Row[],
    scope: CursorScope,
    page: PageRequest,
    positionOf: (row: Row) => CursorPosition
  ): { rows: Row[]; nextCursor: string | null } {
    if (rows.length <= page.limit) return { rows: [...rows], nextCursor: null }
    const kept = rows.slice(0, page.limit)
    return {
      rows: kept,
      nextCursor: encodeCursor(this.keys, scope, positionOf(kept.at(-1)!)),
    }
  }

  /**
   * One page, end to end: decode the cursor, let `fetch` read `take` rows
   * after it, keep the page and sign the next cursor.
   *
   * ```ts
   * const { rows, nextCursor } = await this.cursors.read(
   *   ["projects", workspaceId, includeArchived],
   *   page,
   *   (keyset) => this.repository.list(workspaceId, includeArchived, keyset),
   *   (row) => [row.cursorAt, row.id]
   * )
   * ```
   */
  async read<Row>(
    scope: CursorScope,
    page: PageRequest,
    fetch: (keyset: Keyset) => Promise<readonly Row[]>,
    positionOf: (row: Row) => CursorPosition
  ): Promise<{ rows: Row[]; nextCursor: string | null }> {
    const rows = await fetch(this.keyset(scope, page))
    return this.page(rows, scope, page, positionOf)
  }
}
