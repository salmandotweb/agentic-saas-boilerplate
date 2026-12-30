import { ApiProperty } from "@nestjs/swagger"
import type { Create__Pascal__, Update__Pascal__ } from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"

import { wireId, wireIdOrNull } from "../../../common/http/wire-id.js"
import type {
  __Pascal__,
  __Pascal__PatchInput,
  Create__Pascal__Input,
} from "../__kebabs__.service.js"

/**
 * The wire shape of `/workspaces/:workspaceId/__kebabs__` and
 * `/__kebabs__/:__camel__Id`, `__camel__Schema` in `@acme/shared/schemas`.
 * Bodies are `create__Pascal__Schema` and `update__Pascal__Schema`, bound by
 * `ZodBodyPipe`.
 */
export class __Pascal__Dto {
  @ApiProperty({ example: "__prefix___01j9xk3m4np6q7r8s9t0v1w2x3" })
  id!: string

  @ApiProperty({ example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" })
  workspace_id!: string

  @ApiProperty({ example: "First __human__" })
  name!: string

  @ApiProperty({
    nullable: true,
    type: String,
    example: "usr_01j9xk3m4np6q7r8s9t0v1w2x3",
    description: "Null once the creating account is gone.",
  })
  created_by!: string | null

  @ApiProperty({ format: "date-time" })
  created_at!: string

  @ApiProperty({ format: "date-time" })
  updated_at!: string
}

export function to__Pascal__Dto(__camel__: __Pascal__): __Pascal__Dto {
  return {
    id: wireId(ID_PREFIXES.__camel__, __camel__.id),
    workspace_id: wireId(ID_PREFIXES.workspace, __camel__.workspaceId),
    name: __camel__.name,
    created_by: wireIdOrNull(ID_PREFIXES.user, __camel__.createdBy),
    created_at: __camel__.createdAt.toISOString(),
    updated_at: __camel__.updatedAt.toISOString(),
  }
}

/** The `POST` body, as the service's field names. */
export function fromCreate__Pascal__(
  body: Create__Pascal__
): Create__Pascal__Input {
  return { name: body.name }
}

/** The `PATCH` body, as the service's field names; absent stays absent. */
export function from__Pascal__Patch(
  body: Update__Pascal__
): __Pascal__PatchInput {
  return { name: body.name }
}
