import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseInterceptors,
} from "@nestjs/common"
import {
  ApiCookieAuth,
  ApiNoContentResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from "@nestjs/swagger"
import {
  type CreateUpload,
  createUploadSchema,
  envelopeSchema,
  type ListUploadsQuery,
  listUploadsQuerySchema,
  type StartedUpload,
  startedUploadSchema,
  type UploadDownload,
  uploadDownloadSchema,
} from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"

import { Auth } from "../../common/auth/auth.decorator.js"
import { CurrentWorkspace } from "../../common/auth/current-workspace.decorator.js"
import { Roles } from "../../common/auth/roles.decorator.js"
import {
  ApiEnvelopeResponse,
  ApiPageQuery,
  ApiPageResponse,
  type CursorPage,
  cursorPage,
  type Envelope,
  envelope,
} from "../../common/http/response-envelope.js"
import { ParseIdPipe } from "../../common/pipes/parse-id.pipe.js"
import {
  ApiZodBody,
  ApiZodResponse,
  ZodBodyPipe,
  ZodQueryPipe,
} from "../../common/pipes/zod-body.pipe.js"
import { ApiProblems } from "../../common/problems/problem-details.dto.js"
import { RouteClass } from "../../common/route-class.decorator.js"
import { RequireAfterCommit } from "../../common/tenant/require-after-commit.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import {
  fromCreateUpload,
  toStartedUploadDto,
  toUploadDownloadDto,
  toUploadDto,
  UploadDto,
} from "./dto/upload.dto.js"
import { UploadsService } from "./uploads.service.js"

const WORKSPACE_PARAM = {
  name: "workspaceId",
  example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
}
const ITEM_PARAM = {
  name: "uploadId",
  example: "upl_01j9xk3m4np6q7r8s9t0v1w2x3",
}

/**
 * Uploads (`docs/modules/uploads.md`): the collection scoped by its
 * Workspace, one addressed by its id alone (ADR-006), the guard reading its
 * Workspace from the id. Every route takes a browser session; a `viewer`
 * reads and downloads and a `member` uploads and deletes. The file itself
 * never comes here: a browser sends it to storage on the link `POST`
 * answers, and fetches it on the link `…/download` answers.
 */
@ApiTags("uploads")
@ApiCookieAuth()
@ApiProblems(HttpStatus.UNAUTHORIZED, HttpStatus.NOT_FOUND)
@UseInterceptors(TenantTransactionInterceptor)
@Controller()
export class UploadsController {
  constructor(private readonly uploads: UploadsService) {}

  @Get("workspaces/:workspaceId/uploads")
  @RouteClass("list")
  @Auth("session")
  @ApiParam(WORKSPACE_PARAM)
  @ApiPageQuery()
  @ApiOperation({
    operationId: "uploads_list",
    summary: "Uploads of a workspace",
    description:
      "Newest first, keyset paged. An upload whose file has not been confirmed is listed with `confirmed_at` null.",
  })
  @ApiPageResponse(UploadDto)
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async list(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Query(new ZodQueryPipe(listUploadsQuerySchema)) query: ListUploadsQuery
  ): Promise<CursorPage<UploadDto>> {
    const page = await this.uploads.list(scope, query)
    return cursorPage(page, toUploadDto)
  }

  @Post("workspaces/:workspaceId/uploads")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.CREATED)
  @Auth("session")
  @Roles("member")
  @Header("Cache-Control", "no-store")
  @ApiParam(WORKSPACE_PARAM)
  @ApiOperation({
    operationId: "uploads_start",
    summary: "Start an upload",
    description:
      "The body is `createUploadSchema`: the file's name, type and size. Answers the upload and `target`, one signed `PUT` that takes exactly that file: send the file to `target.url` with `target.headers`, then `POST /uploads/:uploadId/confirm`. 422 for a type off the list or a size over the limit; 403 `plan_limit_reached` when the file would take the workspace past its plan's storage; 409 `provider_unavailable` when file storage is not set up. Not keyed: the answer carries a signed link that is never stored, and a retry starts another upload, which holds storage only until it lapses.",
  })
  @ApiZodBody(createUploadSchema)
  @ApiZodResponse(envelopeSchema(startedUploadSchema), HttpStatus.CREATED)
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async start(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Body(new ZodBodyPipe(createUploadSchema)) body: CreateUpload
  ): Promise<Envelope<StartedUpload>> {
    const started = await this.uploads.start(scope, fromCreateUpload(body))
    return envelope(toStartedUploadDto(started))
  }

  @Get("uploads/:uploadId")
  @RouteClass("detail")
  @Auth("session")
  @ApiParam(ITEM_PARAM)
  @ApiOperation({
    operationId: "uploads_get",
    summary: "One upload",
  })
  @ApiEnvelopeResponse(UploadDto)
  @ApiProblems(HttpStatus.UNPROCESSABLE_ENTITY)
  async get(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("uploadId", new ParseIdPipe(ID_PREFIXES.upload, "uploadId"))
    uploadId: string
  ): Promise<Envelope<UploadDto>> {
    const found = await this.uploads.get(scope, uploadId)
    return envelope(toUploadDto(found))
  }

  @Post("uploads/:uploadId/confirm")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.OK)
  @Auth("session")
  @Roles("member")
  @RequireAfterCommit()
  @ApiParam(ITEM_PARAM)
  @ApiOperation({
    operationId: "uploads_confirm",
    summary: "Confirm an upload once its file is sent",
    description:
      "Looks at the file in storage and, when it is there and the size the upload was started for, answers the upload with `confirmed_at` set and records `upload.created`. Confirming again answers the same and records nothing. 409 `conflict` when the file has not arrived, is another size, or the upload lapsed; 409 `provider_unavailable` when file storage is not set up; 503 when storage does not answer.",
  })
  @ApiEnvelopeResponse(UploadDto)
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY,
    HttpStatus.SERVICE_UNAVAILABLE
  )
  async confirm(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("uploadId", new ParseIdPipe(ID_PREFIXES.upload, "uploadId"))
    uploadId: string
  ): Promise<Envelope<UploadDto>> {
    return envelope(await this.uploads.confirm(scope, uploadId))
  }

  @Get("uploads/:uploadId/download")
  @RouteClass("detail")
  @Auth("session")
  @Header("Cache-Control", "no-store")
  @ApiParam(ITEM_PARAM)
  @ApiOperation({
    operationId: "uploads_download",
    summary: "A short-lived link to the file",
    description:
      "Answers a signed link that fetches the file as an attachment until `expires_at`, a few minutes away. Ask again for another; never store one. 409 `conflict` for an upload that was not confirmed; 409 `provider_unavailable` when file storage is not set up.",
  })
  @ApiZodResponse(envelopeSchema(uploadDownloadSchema))
  @ApiProblems(HttpStatus.CONFLICT, HttpStatus.UNPROCESSABLE_ENTITY)
  async download(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("uploadId", new ParseIdPipe(ID_PREFIXES.upload, "uploadId"))
    uploadId: string
  ): Promise<Envelope<UploadDownload>> {
    const link = await this.uploads.download(scope, uploadId)
    return envelope(toUploadDownloadDto(link))
  }

  @Delete("uploads/:uploadId")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Auth("session")
  @Roles("member")
  @ApiParam(ITEM_PARAM)
  @ApiOperation({
    operationId: "uploads_delete",
    summary: "Delete an upload and its file",
    description:
      "Deletes the upload, then removes its file from storage. The `upload.deleted` audit event outlives it.",
  })
  @ApiNoContentResponse()
  @ApiProblems(
    HttpStatus.FORBIDDEN,
    HttpStatus.CONFLICT,
    HttpStatus.UNPROCESSABLE_ENTITY
  )
  async remove(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("uploadId", new ParseIdPipe(ID_PREFIXES.upload, "uploadId"))
    uploadId: string
  ): Promise<void> {
    await this.uploads.remove(scope, uploadId)
  }
}
