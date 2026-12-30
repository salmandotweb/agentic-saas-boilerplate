import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseInterceptors,
} from "@nestjs/common"
import {
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger"
import {
  type CreateProject,
  createProjectSchema,
  type ListProjectsQuery,
  listProjectsQuerySchema,
  type UpdateProject,
  updateProjectSchema,
} from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"

import { Auth } from "../../common/auth/auth.decorator.js"
import { CurrentWorkspace } from "../../common/auth/current-workspace.decorator.js"
import { Roles } from "../../common/auth/roles.decorator.js"
import { TokenScope } from "../../common/auth/token-scope.decorator.js"
import {
  ApiEnvelopeResponse,
  ApiPageQuery,
  ApiPageResponse,
  type CursorPage,
  cursorPage,
  type Envelope,
  envelope,
} from "../../common/http/response-envelope.js"
import { Idempotent } from "../../common/idempotency/idempotent.decorator.js"
import { ParseIdPipe } from "../../common/pipes/parse-id.pipe.js"
import {
  ApiZodBody,
  ZodBodyPipe,
  ZodQueryPipe,
} from "../../common/pipes/zod-body.pipe.js"
import { ApiProblems } from "../../common/problems/problem-details.dto.js"
import { RouteClass } from "../../common/route-class.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import {
  fromCreateProject,
  fromProjectPatch,
  ProjectDto,
  toProjectDto,
} from "./dto/project.dto.js"
import { ProjectsService } from "./projects.service.js"

const WORKSPACE_PARAM = {
  name: "workspaceId",
  example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
}
const PROJECT_PARAM = {
  name: "projectId",
  example: "proj_01j9xk3m4np6q7r8s9t0v1w2x3",
}

/**
 * Projects (scope 03): the collection scoped by its Workspace, a Project
 * addressed by its id alone (ADR-006), the guard reading its Workspace from
 * the id. Reads and writes take a browser session or a service token with
 * the matching scope; deleting needs a person.
 */
@ApiTags("projects")
@ApiCookieAuth()
@ApiProblems(HttpStatus.UNAUTHORIZED, HttpStatus.NOT_FOUND)
@UseInterceptors(TenantTransactionInterceptor)
@Controller()
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Get("workspaces/:workspaceId/projects")
  @RouteClass("list")
  @Auth("session", "token")
  @TokenScope("projects:read")
  @ApiParam(WORKSPACE_PARAM)
  @ApiPageQuery()
  @ApiQuery({ name: "include_archived", required: false, type: Boolean })
  @ApiOperation({
    operationId: "projects_list",
    summary: "Projects of a workspace",
    description:
      "Newest first, keyset paged. Archived projects are excluded unless `include_archived=true`.",
  })
  @ApiPageResponse(ProjectDto)
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async list(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Query(new ZodQueryPipe(listProjectsQuerySchema)) query: ListProjectsQuery
  ): Promise<CursorPage<ProjectDto>> {
    const page = await this.projects.list(scope, query.include_archived, query)
    return cursorPage(page, toProjectDto)
  }

  @Post("workspaces/:workspaceId/projects")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.CREATED)
  @Auth("session", "token")
  @TokenScope("projects:write")
  @Roles("member")
  @Idempotent()
  @ApiParam(WORKSPACE_PARAM)
  @ApiOperation({
    operationId: "projects_create",
    summary: "Create a project",
    description:
      "The body is `createProjectSchema`. Past the plan's `projects` (active projects) it is 403 `plan_limit_reached`, whose body names the limit, the count and the upgrade path. With an `Idempotency-Key`, a retry is answered with the first 201 and its body, and creates no second project.",
  })
  @ApiZodBody(createProjectSchema)
  @ApiEnvelopeResponse(ProjectDto, HttpStatus.CREATED)
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async create(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Body(new ZodBodyPipe(createProjectSchema)) body: CreateProject
  ): Promise<Envelope<ProjectDto>> {
    const project = await this.projects.create(scope, fromCreateProject(body))
    return envelope(toProjectDto(project))
  }

  @Get("projects/:projectId")
  @RouteClass("detail")
  @Auth("session", "token")
  @TokenScope("projects:read")
  @ApiParam(PROJECT_PARAM)
  @ApiOperation({ operationId: "projects_get", summary: "One project" })
  @ApiEnvelopeResponse(ProjectDto)
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async get(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("projectId", new ParseIdPipe(ID_PREFIXES.project, "projectId"))
    projectId: string
  ): Promise<Envelope<ProjectDto>> {
    const project = await this.projects.get(scope, projectId)
    return envelope(toProjectDto(project))
  }

  @Patch("projects/:projectId")
  @RouteClass("mutation")
  @Auth("session", "token")
  @TokenScope("projects:write")
  @Roles("member")
  @ApiParam(PROJECT_PARAM)
  @ApiOperation({
    operationId: "projects_update",
    summary: "Rename, re-slug, describe, archive or restore a project",
    description:
      "A merge-patch (`updateProjectSchema`): omitted fields stay as they are, `description: null` clears it, and `archived` sets or clears `archived_at`. `archived` needs an admin (403 for a member or a service token, and nothing changes); restoring past the plan's `projects` is 403 `plan_limit_reached`. An archived project is read-only: a patch of its fields is 409 unless the same patch restores it.",
  })
  @ApiZodBody(updateProjectSchema)
  @ApiEnvelopeResponse(ProjectDto)
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async update(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("projectId", new ParseIdPipe(ID_PREFIXES.project, "projectId"))
    projectId: string,
    @Body(new ZodBodyPipe(updateProjectSchema)) body: UpdateProject
  ): Promise<Envelope<ProjectDto>> {
    const project = await this.projects.update(
      scope,
      projectId,
      fromProjectPatch(body)
    )
    return envelope(toProjectDto(project))
  }

  @Delete("projects/:projectId")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Auth("session")
  @Roles("admin")
  @ApiParam(PROJECT_PARAM)
  @ApiOperation({
    operationId: "projects_delete",
    summary: "Delete a project",
    description:
      "Needs an admin. The `project.deleted` audit event outlives the project.",
  })
  @ApiNoContentResponse()
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async remove(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("projectId", new ParseIdPipe(ID_PREFIXES.project, "projectId"))
    projectId: string
  ): Promise<void> {
    await this.projects.remove(scope, projectId)
  }
}
