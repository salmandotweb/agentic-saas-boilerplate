import { applyDecorators, Injectable, type PipeTransform } from "@nestjs/common"
import { ApiBody, ApiResponse } from "@nestjs/swagger"
import { z } from "zod"

import { Problems } from "../problems/problem.exception.js"

/** Issues reported per response; the rest is summarised in `detail`. */
const MAX_ISSUES = 20

/**
 * Validates a body against its shared Zod schema from
 * `@acme/shared/schemas` (ADR-002, architecture 04) — the one
 * definition the web app types its requests with too. Every input schema is a
 * `z.strictObject`, so an unknown key is refused rather than dropped. Returns
 * the parsed value (defaults applied, strings trimmed where the schema says)
 * or answers `422 validation_failed` with the first issues as `errors[]`.
 *
 * ```ts
 * @Post()
 * create(@Body(new ZodBodyPipe(createProjectSchema)) body: CreateProject) {}
 * ```
 */
@Injectable()
export class ZodBodyPipe<T extends z.ZodType> implements PipeTransform {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.output<T> {
    // A write sent with no body at all is an empty object, so its schema's
    // own rules decide whether that is enough.
    const result = this.schema.safeParse(value === undefined ? {} : value)
    if (result.success) return result.data
    const issues = result.error.issues
    throw Problems.validation(
      issues.slice(0, MAX_ISSUES).map((issue) => ({
        path: issue.path.map(String).join("."),
        message: issue.message,
        code: issue.code,
      })),
      `${issues.length} ${issues.length === 1 ? "field is" : "fields are"} invalid.`
    )
  }
}

/**
 * The same validation for a query string (`@Query(new ZodQueryPipe(…))`): a
 * list's `?cursor=`, `?limit=` and filters, each schema extending
 * `pageQuerySchema`, strict like every input, so a misspelt parameter is a
 * `422` rather than a filter silently not applied.
 */
@Injectable()
export class ZodQueryPipe<T extends z.ZodType> extends ZodBodyPipe<T> {}

/**
 * Documents a request body from the same Zod schema `ZodBodyPipe` validates
 * it with, so the OpenAPI document and the validation cannot describe two
 * different bodies.
 */
export function ApiZodBody(schema: z.ZodType, description?: string) {
  const json = z.toJSONSchema(schema, {
    io: "input",
    target: "openapi-3.0",
    unrepresentable: "any",
  }) as Record<string, unknown>
  delete json.$schema
  return applyDecorators(
    ApiBody({
      schema: json,
      ...(description ? { description } : {}),
    } as Parameters<typeof ApiBody>[0])
  )
}

/** Documents an output using its canonical shared schema. */
export function ApiZodResponse(schema: z.ZodType, status = 200) {
  const json = z.toJSONSchema(schema, {
    io: "output",
    target: "openapi-3.0",
    unrepresentable: "any",
  }) as Record<string, unknown>
  delete json.$schema
  return ApiResponse({ status, schema: json } as Parameters<
    typeof ApiResponse
  >[0])
}
