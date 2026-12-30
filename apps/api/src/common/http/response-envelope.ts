import { applyDecorators, HttpStatus, type Type } from "@nestjs/common"
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "@acme/shared/constants/app"
import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  ApiQuery,
  ApiResponse,
  getSchemaPath,
} from "@nestjs/swagger"
import {
  type CursorPage,
  type Envelope,
  toCursorPage,
} from "@acme/shared/types/pagination"

import type { Paged } from "./cursor.js"

/**
 * The response shape, and the whole of it (architecture 04 § Pagination):
 *
 * - a single resource is `{ data: { … } }` (`Envelope<T>`), so a client
 *   unwraps one resource the same way it unwraps a page;
 * - every list is `{ data, next_cursor, has_more }` (`CursorPage<T>`), keyset
 *   paged, including a list that will never have a second page.
 *
 * Failures are `application/problem+json` with a status that says so; there
 * is no `{ ok: false }`.
 */
export type { CursorPage, Envelope }

/** `{ data }` around one resource. */
export function envelope<T>(data: T): Envelope<T> {
  return { data }
}

/** A service's page, its items mapped to the wire, as `toCursorPage` builds it. */
export function cursorPage<T, W>(
  page: Paged<T>,
  toWire: (item: T) => W
): CursorPage<W> {
  return toCursorPage(page.items.map(toWire), page.nextCursor, page.totalCount)
}

/** The page fields beside `data`, for the OpenAPI document. */
class CursorPageFields {
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Opaque and signed. Pass it back as `?cursor=` for the next page; null is the last page. It belongs to the query that produced it.",
  })
  next_cursor!: string | null

  @ApiProperty({ description: "Always `next_cursor !== null`." })
  has_more!: boolean

  @ApiPropertyOptional({
    description: "Only where counting is cheap; never assume it is present.",
  })
  total_count?: number
}

/** Documents `{ data: model }`. */
export function ApiEnvelopeResponse<T extends Type<unknown>>(
  model: T,
  status: HttpStatus = HttpStatus.OK,
  description?: string
) {
  return applyDecorators(
    ApiExtraModels(model),
    ApiResponse({
      status,
      ...(description ? { description } : {}),
      schema: {
        type: "object",
        required: ["data"],
        properties: { data: { $ref: getSchemaPath(model) } },
      },
    })
  )
}

/** Documents `{ data: model[], next_cursor, has_more, total_count? }`. */
export function ApiPageResponse<T extends Type<unknown>>(
  model: T,
  description?: string
) {
  return applyDecorators(
    ApiExtraModels(CursorPageFields, model),
    ApiResponse({
      status: HttpStatus.OK,
      ...(description ? { description } : {}),
      schema: {
        allOf: [
          { $ref: getSchemaPath(CursorPageFields) },
          {
            type: "object",
            required: ["data", "next_cursor", "has_more"],
            properties: {
              data: { type: "array", items: { $ref: getSchemaPath(model) } },
            },
          },
        ],
      },
    })
  )
}

/** Documents `?cursor=` and `?limit=`, which every list takes. */
export function ApiPageQuery() {
  return applyDecorators(
    ApiQuery({
      name: "cursor",
      required: false,
      type: String,
      description: "The previous page's `next_cursor`.",
    }),
    ApiQuery({
      name: "limit",
      required: false,
      type: Number,
      schema: {
        minimum: 1,
        maximum: MAX_PAGE_SIZE,
        default: DEFAULT_PAGE_SIZE,
      },
    })
  )
}
