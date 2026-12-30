import { applyDecorators, HttpStatus } from "@nestjs/common"
import { ApiProperty, ApiPropertyOptional, ApiResponse } from "@nestjs/swagger"

import { PLAN } from "@acme/shared/constants/enums"
import { COUNTED_LIMITS } from "@acme/shared/types/problem"

import { PROBLEM_CODES } from "./problem-codes.js"

export class ProblemErrorDto {
  @ApiPropertyOptional({ example: "name" })
  path?: string

  @ApiProperty({ example: "must be at least 2 characters" })
  message!: string

  @ApiPropertyOptional({ example: "invalid_format" })
  code?: string
}

/** The limit a `plan_limit_reached` problem names. */
export class PlanLimitDto {
  @ApiProperty({
    enum: COUNTED_LIMITS,
    example: "seats",
    description: "The `PlanLimits` key, verbatim.",
  })
  key!: string

  @ApiProperty({
    example: 3,
    description: "Its value on the workspace's plan.",
  })
  value!: number
}

/** RFC 9457 body returned for every non-2xx response. */
export class ProblemDetailsDto {
  @ApiProperty({ example: "urn:acme:problem:validation_failed" })
  type!: string

  @ApiProperty({ example: "Validation failed" })
  title!: string

  @ApiProperty({ example: 422 })
  status!: number

  @ApiProperty({ example: "1 field is invalid." })
  detail!: string

  @ApiProperty({
    enum: Object.keys(PROBLEM_CODES),
    example: "validation_failed",
  })
  code!: string

  @ApiProperty({ example: "req_0193f4c21f7a7c8ea1b2c3d4e5f60718" })
  request_id!: string

  @ApiPropertyOptional({ type: [ProblemErrorDto] })
  errors?: ProblemErrorDto[]

  @ApiPropertyOptional({
    type: PlanLimitDto,
    description: "`plan_limit_reached` only: the limit that is full.",
  })
  limit?: PlanLimitDto

  @ApiPropertyOptional({
    example: 3,
    description:
      "`plan_limit_reached` only: the count the limit was measured against — how many the workspace holds, the refused one not counted.",
  })
  current?: number

  @ApiPropertyOptional({
    enum: PLAN,
    nullable: true,
    example: "pro",
    description:
      "`plan_limit_reached` only: the first plan above the workspace's that admits it, or null when none does.",
  })
  upgrade_path?: string | null
}

const DESCRIPTIONS: Partial<Record<number, string>> = {
  401: "Missing, expired or revoked credential",
  403: "Not allowed for this caller; `code` says why",
  404: "Unknown id, or a resource outside the workspace of the caller",
  409: "Conflict with the current state",
  412: "Precondition failed",
  413: "Body larger than the limit",
  422: "Validation failed; see errors[]",
  429: "Rate limited; honour Retry-After",
  503: "Temporarily unavailable",
}

/** Documents the problem+json response for each status on a handler. */
export function ApiProblems(...statuses: HttpStatus[]) {
  return applyDecorators(
    ...statuses.map((status) =>
      ApiResponse({
        status,
        type: ProblemDetailsDto,
        description: DESCRIPTIONS[status] ?? "Problem",
      })
    )
  )
}
