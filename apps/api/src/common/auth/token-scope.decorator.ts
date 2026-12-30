import { applyDecorators, SetMetadata } from "@nestjs/common"
import { ApiBearerAuth } from "@nestjs/swagger"
import type { ServiceTokenScope } from "@acme/shared/schemas"
export const TOKEN_SCOPE_KEY = "acme:token-scope"
export const TokenScope = (scope: ServiceTokenScope) =>
  applyDecorators(
    SetMetadata(TOKEN_SCOPE_KEY, scope),
    ApiBearerAuth("serviceToken")
  )
