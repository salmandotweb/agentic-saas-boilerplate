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
  ApiTags,
} from "@nestjs/swagger"
import {
  type CreateWorkspace,
  createWorkspaceSchema,
  type InviteMember,
  inviteMemberSchema,
  type PageQueryParsed,
  pageQuerySchema,
  type TransferWorkspace,
  transferWorkspaceSchema,
  type UpdateMember,
  updateMemberSchema,
  type UpdateWorkspace,
  updateWorkspaceSchema,
} from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"

import { type UserActor, CurrentUser } from "../../common/auth/actor.js"
import { Auth } from "../../common/auth/auth.decorator.js"
import { CurrentWorkspace } from "../../common/auth/current-workspace.decorator.js"
import { Roles } from "../../common/auth/roles.decorator.js"
import { Idempotent } from "../../common/idempotency/idempotent.decorator.js"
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
  ZodBodyPipe,
  ZodQueryPipe,
} from "../../common/pipes/zod-body.pipe.js"
import { ApiProblems } from "../../common/problems/problem-details.dto.js"
import { RouteClass } from "../../common/route-class.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import {
  fromTransferWorkspace,
  InvitationDto,
  MemberDto,
  toInvitationDto,
  toMemberDto,
  toWorkspaceDto,
  WorkspaceDto,
} from "./dto/workspace.dto.js"
import { WorkspacesService } from "./workspaces.service.js"

const WORKSPACE_PARAM = {
  name: "workspaceId",
  example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
}
const USER_PARAM = {
  name: "userId",
  example: "usr_01j9xk3m4np6q7r8s9t0v1w2x3",
  description: "A Member is addressed by its User's id.",
}
const INVITATION_PARAM = {
  name: "invitationId",
  example: "inv_01j9xk3m4np6q7r8s9t0v1w2x3",
}

/**
 * Workspaces and their Members (scope 02).
 *
 * The Member and invitation-admin routes stay under
 * `/workspaces/:workspaceId/…`, the two exemptions from flat routes
 * (architecture 04): a Member has no id of its own, only the pair
 * `(workspace_id, user_id)`, and `/invitations/:token` is the
 * public token path, so an admin route by id stays off it.
 *
 * The `@Roles()` floor is the coarse gate the guard applies from the route; the
 * service re-checks the specific permission against `core/roles.ts`, because
 * a decorator says who may reach the handler and the domain says what the
 * handler may do.
 */
@ApiTags("workspaces")
@ApiCookieAuth()
@ApiProblems(HttpStatus.UNAUTHORIZED, HttpStatus.UNPROCESSABLE_ENTITY)
@UseInterceptors(TenantTransactionInterceptor)
@Controller()
export class WorkspacesController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get("workspaces")
  @RouteClass("list")
  @Auth("session")
  @ApiPageQuery()
  @ApiOperation({
    operationId: "workspaces_list",
    summary: "Workspaces the caller belongs to",
    description: "Oldest first, keyset paged.",
  })
  @ApiPageResponse(WorkspaceDto)
  async list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodQueryPipe(pageQuerySchema)) query: PageQueryParsed
  ): Promise<CursorPage<WorkspaceDto>> {
    const page = await this.workspaces.listForUser(actor.userId, query)
    return cursorPage(page, toWorkspaceDto)
  }

  @Post("workspaces")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.CREATED)
  @Auth("session")
  @ApiOperation({
    operationId: "workspaces_create",
    summary: "Create a workspace",
    description:
      "The body is `createWorkspaceSchema`. The caller becomes its owner. The slug is derived from the name when omitted and suffixed if taken. An account that already owns `maxWorkspacesPerOwner` (10) Workspaces is refused with `409 conflict`.",
  })
  @ApiZodBody(createWorkspaceSchema)
  @ApiEnvelopeResponse(WorkspaceDto, HttpStatus.CREATED)
  @ApiProblems(HttpStatus.CONFLICT)
  async create(
    @Body(new ZodBodyPipe(createWorkspaceSchema)) body: CreateWorkspace,
    @CurrentUser() actor: UserActor
  ): Promise<Envelope<WorkspaceDto>> {
    const workspace = await this.workspaces.create(body, actor.userId)
    return envelope(toWorkspaceDto(workspace))
  }

  @Get("workspaces/:workspaceId")
  @RouteClass("detail")
  @Auth("session")
  @ApiParam(WORKSPACE_PARAM)
  @ApiOperation({ operationId: "workspaces_get", summary: "One workspace" })
  @ApiEnvelopeResponse(WorkspaceDto)
  @ApiProblems(HttpStatus.NOT_FOUND)
  async get(
    @CurrentWorkspace() scope: WorkspaceContext,
    @CurrentUser() actor: UserActor
  ): Promise<Envelope<WorkspaceDto>> {
    const workspace = await this.workspaces.getFor(
      scope.workspaceId,
      actor.userId
    )
    return envelope(toWorkspaceDto(workspace))
  }

  @Patch("workspaces/:workspaceId")
  @RouteClass("mutation")
  @Auth("session")
  @Roles("admin")
  @ApiParam(WORKSPACE_PARAM)
  @ApiOperation({
    operationId: "workspaces_update",
    summary: "Rename or re-slug a workspace",
    description:
      "A merge-patch (`updateWorkspaceSchema`): omitted fields stay as they are.",
  })
  @ApiZodBody(updateWorkspaceSchema)
  @ApiEnvelopeResponse(WorkspaceDto)
  @ApiProblems(HttpStatus.FORBIDDEN, HttpStatus.NOT_FOUND, HttpStatus.CONFLICT)
  async update(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Body(new ZodBodyPipe(updateWorkspaceSchema)) body: UpdateWorkspace,
    @CurrentUser() actor: UserActor
  ): Promise<Envelope<WorkspaceDto>> {
    const workspace = await this.workspaces.update(
      scope.workspaceId,
      actor.userId,
      body
    )
    return envelope(toWorkspaceDto(workspace))
  }

  @Delete("workspaces/:workspaceId")
  @RouteClass("admin")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Auth("session")
  @Roles("owner")
  @ApiParam(WORKSPACE_PARAM)
  @ApiOperation({
    operationId: "workspaces_delete",
    summary: "Delete a workspace and everything in it",
  })
  @ApiNoContentResponse()
  @ApiProblems(HttpStatus.FORBIDDEN, HttpStatus.NOT_FOUND)
  async remove(
    @CurrentWorkspace() scope: WorkspaceContext,
    @CurrentUser() actor: UserActor
  ): Promise<void> {
    await this.workspaces.remove(scope.workspaceId, actor.userId)
  }

  @Post("workspaces/:workspaceId/transfer")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.OK)
  @Auth("session")
  @Roles("owner")
  @ApiParam(WORKSPACE_PARAM)
  @ApiOperation({
    operationId: "workspaces_transfer",
    summary: "Transfer ownership to another member",
    description:
      "The body is `transferWorkspaceSchema`, `{ user_id }`. The owner only. In one transaction the Member named becomes the owner and `owner_id`, and the caller becomes an admin, with one `member.role_changed` audit event for each. A `user_id` that is not a Member is 404; the caller's own is 409. Returns the Workspace with its new `owner_id`.",
  })
  @ApiZodBody(transferWorkspaceSchema)
  @ApiEnvelopeResponse(WorkspaceDto)
  @ApiProblems(HttpStatus.FORBIDDEN, HttpStatus.NOT_FOUND, HttpStatus.CONFLICT)
  async transfer(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Body(new ZodBodyPipe(transferWorkspaceSchema)) body: TransferWorkspace,
    @CurrentUser() actor: UserActor
  ): Promise<Envelope<WorkspaceDto>> {
    const workspace = await this.workspaces.transferOwnership(
      scope.workspaceId,
      actor.userId,
      fromTransferWorkspace(body)
    )
    return envelope(toWorkspaceDto(workspace))
  }

  @Get("workspaces/:workspaceId/members")
  @RouteClass("list")
  @Auth("session")
  @ApiParam(WORKSPACE_PARAM)
  @ApiPageQuery()
  @ApiOperation({
    operationId: "workspaces_list_members",
    summary: "Members of a workspace",
    description: "In the order they joined, keyset paged.",
  })
  @ApiPageResponse(MemberDto)
  @ApiProblems(HttpStatus.NOT_FOUND)
  async listMembers(
    @CurrentWorkspace() scope: WorkspaceContext,
    @CurrentUser() actor: UserActor,
    @Query(new ZodQueryPipe(pageQuerySchema)) query: PageQueryParsed
  ): Promise<CursorPage<MemberDto>> {
    const page = await this.workspaces.listMembers(
      scope.workspaceId,
      actor.userId,
      query
    )
    return cursorPage(page, toMemberDto)
  }

  @Post("workspaces/:workspaceId/members")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.CREATED)
  @Auth("session")
  @Roles("admin")
  @Idempotent()
  @ApiParam(WORKSPACE_PARAM)
  @ApiOperation({
    operationId: "workspaces_invite_member",
    summary: "Invite someone by email",
    description:
      "The body is `inviteMemberSchema`, `{ email, role }`, never `owner`. Always an invitation, emailed as a single-use `/invite/:token` link: an address that already has an account joins only by accepting it. Re-inviting an address whose invitation is pending or expired sends a new link on the same row, for this role, and returns it. A current Member is 409. An invitation takes a seat (Members plus open invitations): past the plan's `seats` it is 403 `plan_limit_reached`, whose body names the limit, the count and the upgrade path. A caller whose email address is not confirmed yet is 403 `email_unverified`, and nothing is sent. With an `Idempotency-Key`, a retry is answered with the first 201 and its body, and sends no second link.",
  })
  @ApiZodBody(inviteMemberSchema)
  @ApiEnvelopeResponse(InvitationDto, HttpStatus.CREATED)
  @ApiProblems(HttpStatus.FORBIDDEN, HttpStatus.NOT_FOUND, HttpStatus.CONFLICT)
  async invite(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Body(new ZodBodyPipe(inviteMemberSchema)) body: InviteMember,
    @CurrentUser() actor: UserActor
  ): Promise<Envelope<InvitationDto>> {
    const invitation = await this.workspaces.invite(
      scope.workspaceId,
      actor.userId,
      body
    )
    return envelope(toInvitationDto(invitation))
  }

  @Get("workspaces/:workspaceId/invitations")
  @RouteClass("list")
  @Auth("session")
  @Roles("admin")
  @ApiParam(WORKSPACE_PARAM)
  @ApiPageQuery()
  @ApiOperation({
    operationId: "workspaces_list_invitations",
    summary: "Invitations, newest first",
    description: "Keyset paged; each carries its derived state.",
  })
  @ApiPageResponse(InvitationDto)
  @ApiProblems(HttpStatus.FORBIDDEN, HttpStatus.NOT_FOUND)
  async listInvitations(
    @CurrentWorkspace() scope: WorkspaceContext,
    @CurrentUser() actor: UserActor,
    @Query(new ZodQueryPipe(pageQuerySchema)) query: PageQueryParsed
  ): Promise<CursorPage<InvitationDto>> {
    const page = await this.workspaces.listInvitations(
      scope.workspaceId,
      actor.userId,
      query
    )
    return cursorPage(page, toInvitationDto)
  }

  @Post("workspaces/:workspaceId/invitations/:invitationId/resend")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.OK)
  @Auth("session")
  @Roles("admin")
  @ApiParam(WORKSPACE_PARAM)
  @ApiParam(INVITATION_PARAM)
  @ApiOperation({
    operationId: "workspaces_resend_invitation",
    summary: "Send an invitation again",
    description:
      "A new token and expiry on the same row, emailed as a new link; the previous link stops working. An accepted or revoked invitation is 409. An expired one takes a seat again, so past the plan's `seats` it is 403 `plan_limit_reached`. A caller whose email address is not confirmed yet is 403 `email_unverified`, and nothing is sent.",
  })
  @ApiEnvelopeResponse(InvitationDto)
  @ApiProblems(HttpStatus.FORBIDDEN, HttpStatus.NOT_FOUND, HttpStatus.CONFLICT)
  async resendInvitation(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param(
      "invitationId",
      new ParseIdPipe(ID_PREFIXES.invitation, "invitationId")
    )
    invitationId: string,
    @CurrentUser() actor: UserActor
  ): Promise<Envelope<InvitationDto>> {
    const invitation = await this.workspaces.resendInvitation(
      scope.workspaceId,
      actor.userId,
      invitationId
    )
    return envelope(toInvitationDto(invitation))
  }

  @Delete("workspaces/:workspaceId/invitations/:invitationId")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Auth("session")
  @Roles("admin")
  @ApiParam(WORKSPACE_PARAM)
  @ApiParam(INVITATION_PARAM)
  @ApiOperation({
    operationId: "workspaces_revoke_invitation",
    summary: "Revoke an invitation",
    description:
      "Its link stops working and the address is free for a new invitation. Revoking twice is harmless; an accepted invitation is 409 (remove the Member instead).",
  })
  @ApiNoContentResponse()
  @ApiProblems(HttpStatus.FORBIDDEN, HttpStatus.NOT_FOUND, HttpStatus.CONFLICT)
  async revokeInvitation(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param(
      "invitationId",
      new ParseIdPipe(ID_PREFIXES.invitation, "invitationId")
    )
    invitationId: string,
    @CurrentUser() actor: UserActor
  ): Promise<void> {
    await this.workspaces.revokeInvitation(
      scope.workspaceId,
      actor.userId,
      invitationId
    )
  }

  @Patch("workspaces/:workspaceId/members/:userId")
  @RouteClass("mutation")
  @Auth("session")
  @Roles("admin")
  @ApiParam(WORKSPACE_PARAM)
  @ApiParam(USER_PARAM)
  @ApiOperation({
    operationId: "workspaces_set_member_role",
    summary: "Change a member's role",
    description:
      "The body is `updateMemberSchema`. Never assigns `owner`, and never a role above the caller's own.",
  })
  @ApiZodBody(updateMemberSchema)
  @ApiEnvelopeResponse(MemberDto)
  @ApiProblems(HttpStatus.FORBIDDEN, HttpStatus.NOT_FOUND, HttpStatus.CONFLICT)
  async setMemberRole(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("userId", new ParseIdPipe(ID_PREFIXES.user, "userId"))
    userId: string,
    @Body(new ZodBodyPipe(updateMemberSchema)) body: UpdateMember,
    @CurrentUser() actor: UserActor
  ): Promise<Envelope<MemberDto>> {
    const member = await this.workspaces.setMemberRole(
      scope.workspaceId,
      actor.userId,
      userId,
      body.role
    )
    return envelope(toMemberDto(member))
  }

  @Delete("workspaces/:workspaceId/members/:userId")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.NO_CONTENT)
  @Auth("session")
  // Every Member reaches the service, so that anyone can leave; removing
  // someone else is checked there against `member:remove` (architecture 02).
  @Roles("viewer")
  @ApiParam(WORKSPACE_PARAM)
  @ApiParam(USER_PARAM)
  @ApiOperation({
    operationId: "workspaces_remove_member",
    summary: "Remove a member, or leave",
    description:
      "Removing someone else needs admin or above, and never a role above the caller's own (403). A `userId` that is the caller's own leaves the Workspace, which every role but the owner may do. The owner is 409 either way: ownership moves only by `/transfer`. The removed Member's next request to the Workspace is 404.",
  })
  @ApiNoContentResponse()
  @ApiProblems(HttpStatus.FORBIDDEN, HttpStatus.NOT_FOUND, HttpStatus.CONFLICT)
  async removeMember(
    @CurrentWorkspace() scope: WorkspaceContext,
    @Param("userId", new ParseIdPipe(ID_PREFIXES.user, "userId"))
    userId: string,
    @CurrentUser() actor: UserActor
  ): Promise<void> {
    await this.workspaces.removeMember(scope.workspaceId, actor.userId, userId)
  }
}
