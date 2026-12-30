import { ApiProperty } from "@nestjs/swagger"
import {
  PROJECT_STATE,
  type ProjectState,
  projectState,
} from "@acme/shared/constants/derived-state"
import type { CreateProject, UpdateProject } from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"

import { wireId, wireIdOrNull } from "../../../common/http/wire-id.js"
import type {
  CreateProjectInput,
  Project,
  ProjectPatchInput,
} from "../projects.service.js"

/**
 * The wire shape of `/workspaces/:workspaceId/projects` and
 * `/projects/:projectId`, `projectSchema` in `@acme/shared/schemas`.
 * Bodies are `createProjectSchema` and `updateProjectSchema`, bound by
 * `ZodBodyPipe`.
 */
export class ProjectDto {
  @ApiProperty({ example: "proj_01j9xk3m4np6q7r8s9t0v1w2x3" })
  id!: string

  @ApiProperty({ example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" })
  workspace_id!: string

  @ApiProperty({ example: "Checkout revamp" })
  name!: string

  @ApiProperty({ example: "checkout-revamp" })
  slug!: string

  @ApiProperty({ nullable: true, type: String })
  description!: string | null

  @ApiProperty({
    enum: PROJECT_STATE,
    description: "Derived from `archived_at`.",
  })
  state!: ProjectState

  @ApiProperty({
    nullable: true,
    type: String,
    example: "usr_01j9xk3m4np6q7r8s9t0v1w2x3",
    description:
      "Null once the creating account is gone, and when a service token created it.",
  })
  created_by!: string | null

  @ApiProperty({ format: "date-time", nullable: true, type: String })
  archived_at!: string | null

  @ApiProperty({ format: "date-time" })
  created_at!: string

  @ApiProperty({ format: "date-time" })
  updated_at!: string
}

export function toProjectDto(project: Project): ProjectDto {
  return {
    id: wireId(ID_PREFIXES.project, project.id),
    workspace_id: wireId(ID_PREFIXES.workspace, project.workspaceId),
    name: project.name,
    slug: project.slug,
    description: project.description,
    state: projectState(project),
    created_by: wireIdOrNull(ID_PREFIXES.user, project.createdBy),
    archived_at: project.archivedAt?.toISOString() ?? null,
    created_at: project.createdAt.toISOString(),
    updated_at: project.updatedAt.toISOString(),
  }
}

/** The `POST` body, as the service's field names. */
export function fromCreateProject(body: CreateProject): CreateProjectInput {
  return {
    name: body.name,
    slug: body.slug,
    description: body.description,
  }
}

/** The `PATCH` body, as the service's field names; absent stays absent. */
export function fromProjectPatch(body: UpdateProject): ProjectPatchInput {
  return {
    name: body.name,
    slug: body.slug,
    description: body.description,
    archived: body.archived,
  }
}
