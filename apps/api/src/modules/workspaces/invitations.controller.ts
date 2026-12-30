import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UseInterceptors,
} from "@nestjs/common"
import { ApiCookieAuth, ApiOperation, ApiParam, ApiTags } from "@nestjs/swagger"

import { CurrentUser, type UserActor } from "../../common/auth/actor.js"
import { Auth } from "../../common/auth/auth.decorator.js"
import {
  ApiEnvelopeResponse,
  type Envelope,
  envelope,
} from "../../common/http/response-envelope.js"
import { ApiProblems } from "../../common/problems/problem-details.dto.js"
import { RouteClass } from "../../common/route-class.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import {
  AcceptedInvitationDto,
  InvitationPreviewDto,
  toAcceptedInvitationDto,
  toInvitationPreviewDto,
} from "./dto/workspace.dto.js"
import { WorkspacesService } from "./workspaces.service.js"

/**
 * The link in an invitation mail (scope 02). Reading it is
 * public, so the `/invite/:token` page can say what is being joined before
 * anyone signs in; accepting needs a session whose address is the invited
 * one. Neither route carries a scoping id, so the guard opens no Workspace:
 * the caller is not a Member yet, and the service finds the invitation by
 * its token's hash.
 *
 * The token is a path segment, so the emailed `/invite/:token` link can be
 * opened as it is, unlike the `auth_tokens` tokens, which travel in the
 * body; `scrubUrl` redacts it from every log line (architecture 02 §
 * Invitations).
 */
@ApiTags("invitations")
@ApiParam({
  name: "token",
  description: "The single-use secret from the emailed `/invite/:token` link.",
})
@UseInterceptors(TenantTransactionInterceptor)
@Controller("invitations")
export class InvitationsController {
  constructor(private readonly workspaces: WorkspacesService) {}

  @Get(":token")
  @RouteClass("public")
  @Auth("public")
  @ApiOperation({
    operationId: "invitations_get",
    summary: "What an invitation link offers",
    description:
      "The Workspace, who sent it, the invited address masked, the role, and the state derived by `invitationState()` — for a revoked, expired or accepted invitation too. An unknown token, or one a resend replaced, is 404.",
  })
  @ApiEnvelopeResponse(InvitationPreviewDto)
  @ApiProblems(HttpStatus.NOT_FOUND)
  async get(
    @Param("token") token: string
  ): Promise<Envelope<InvitationPreviewDto>> {
    const preview = await this.workspaces.previewInvitation(token)
    return envelope(toInvitationPreviewDto(preview))
  }

  @Post(":token/accept")
  @RouteClass("mutation")
  @HttpCode(HttpStatus.OK)
  @Auth("session")
  @ApiCookieAuth()
  @ApiOperation({
    operationId: "invitations_accept",
    summary: "Join the Workspace behind an invitation",
    description:
      "The session's email must be the invited address, compared case-insensitively (else 403). Adds the Member with the invited role and makes the Workspace the caller's `last_workspace_id`. A revoked, accepted or expired invitation, or a token a resend replaced, is 404.",
  })
  @ApiEnvelopeResponse(AcceptedInvitationDto)
  @ApiProblems(
    HttpStatus.UNAUTHORIZED,
    HttpStatus.FORBIDDEN,
    HttpStatus.NOT_FOUND
  )
  async accept(
    @Param("token") token: string,
    @CurrentUser() user: UserActor
  ): Promise<Envelope<AcceptedInvitationDto>> {
    const accepted = await this.workspaces.acceptInvitation(token, user.userId)
    return envelope(toAcceptedInvitationDto(accepted))
  }
}
