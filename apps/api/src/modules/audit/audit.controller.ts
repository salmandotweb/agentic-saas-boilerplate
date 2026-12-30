import {
  Controller,
  Get,
  HttpStatus,
  Query,
  UseInterceptors,
} from "@nestjs/common"
import {
  ApiCookieAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger"
import {
  auditEventSchema,
  cursorPageSchema,
  type ListAuditEventsQuery,
  listAuditEventsQuerySchema,
} from "@acme/shared/schemas"

import { Auth } from "../../common/auth/auth.decorator.js"
import { CurrentWorkspace } from "../../common/auth/current-workspace.decorator.js"
import { Roles } from "../../common/auth/roles.decorator.js"
import {
  ApiPageQuery,
  cursorPage,
} from "../../common/http/response-envelope.js"
import {
  ApiZodResponse,
  ZodQueryPipe,
} from "../../common/pipes/zod-body.pipe.js"
import { ApiProblems } from "../../common/problems/problem-details.dto.js"
import { RouteClass } from "../../common/route-class.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import { WorkspacesService } from "../workspaces/workspaces.service.js"
import { AuditService } from "./audit.service.js"
import { toAuditEventDto } from "./dto/audit-event.dto.js"

/**
 * The audit log (scope 04): read-only, to an `admin`, on a plan with the
 * `audit_log` feature. There is no write route — events are written by the
 * services whose changes they record.
 */
@ApiTags("audit")
@ApiCookieAuth()
@ApiProblems(HttpStatus.UNAUTHORIZED, HttpStatus.NOT_FOUND)
@UseInterceptors(TenantTransactionInterceptor)
@Controller("workspaces/:workspaceId/audit-events")
export class AuditLogController {
  constructor(
    private readonly audit: AuditService,
    private readonly workspaces: WorkspacesService
  ) {}

  @Get()
  @RouteClass("list")
  @Auth("session")
  @Roles("admin")
  @ApiParam({ name: "workspaceId", example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" })
  @ApiPageQuery()
  @ApiQuery({ name: "event", required: false, type: String })
  @ApiQuery({
    name: "actor",
    required: false,
    type: String,
    description: "An actor type (`user`), a `usr_` id or a `key_` id.",
  })
  @ApiQuery({
    name: "from",
    required: false,
    schema: { type: "string", format: "date-time" },
    description: "Events recorded at or after this instant.",
  })
  @ApiQuery({
    name: "to",
    required: false,
    schema: { type: "string", format: "date-time" },
    description: "Events recorded before this instant.",
  })
  @ApiOperation({
    operationId: "audit_events_list",
    summary: "The workspace's audit log",
    description:
      "Newest first, keyset paged. 403 `feature_not_available` on a plan without the audit log.",
  })
  @ApiZodResponse(cursorPageSchema(auditEventSchema))
  @ApiProblems(HttpStatus.FORBIDDEN, HttpStatus.UNPROCESSABLE_ENTITY)
  async list(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Query(new ZodQueryPipe(listAuditEventsQuerySchema))
    query: ListAuditEventsQuery
  ) {
    await this.workspaces.assertFeature(scope.workspaceId, "audit_log")
    return cursorPage(
      await this.audit.list(scope.workspaceId, query),
      toAuditEventDto
    )
  }
}
