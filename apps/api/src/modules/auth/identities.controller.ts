import {
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  UseInterceptors,
} from "@nestjs/common"
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger"
import { ID_PREFIXES, uuidToId } from "@acme/shared/types/ids"
import { CurrentUser, type UserActor } from "../../common/auth/actor.js"
import { Auth } from "../../common/auth/auth.decorator.js"
import { envelope } from "../../common/http/response-envelope.js"
import { ParseIdPipe } from "../../common/pipes/parse-id.pipe.js"
import { RouteClass } from "../../common/route-class.decorator.js"
import { TenantTransactionInterceptor } from "../../common/tenant/tenant-transaction.interceptor.js"
import { AuthService } from "./auth.service.js"

@ApiTags("auth")
@ApiCookieAuth()
@Auth("session")
@UseInterceptors(TenantTransactionInterceptor)
@Controller("auth/identities")
export class IdentitiesController {
  constructor(private readonly auth: AuthService) {}
  @Get()
  @RouteClass("list")
  @ApiOperation({
    operationId: "auth_identities_list",
    summary: "Linked sign-in accounts",
  })
  async list(@CurrentUser() actor: UserActor) {
    return envelope(
      (await this.auth.identities(actor.userId)).map((row) => ({
        id: uuidToId(row.id, ID_PREFIXES.identity),
        provider: row.provider,
        email: row.email,
        created_at: row.createdAt.toISOString(),
        can_unlink: row.canUnlink,
      }))
    )
  }
  @Delete(":identityId")
  @HttpCode(204)
  @RouteClass("mutation")
  @ApiOperation({
    operationId: "auth_identities_unlink",
    summary: "Remove a linked sign-in account",
  })
  async remove(
    @CurrentUser() actor: UserActor,
    @Param("identityId", new ParseIdPipe(ID_PREFIXES.identity, "identityId"))
    identityId: string
  ) {
    await this.auth.unlinkIdentity(actor.userId, identityId)
  }
}
