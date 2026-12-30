import { Injectable } from "@nestjs/common"
import {
  SERVICE_TOKEN_SCOPE,
  type CreateServiceToken,
  type ServiceToken,
} from "@acme/shared/schemas"
import { ID_PREFIXES, uuidToId } from "@acme/shared/types/ids"
import type { ServiceTokenActor } from "../../common/auth/actor.js"
import { Problems } from "../../common/problems/problem.exception.js"
import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { CursorCodec, type PageRequest } from "../../common/http/cursor.js"
import { WorkspacesService } from "../workspaces/workspaces.service.js"
import { hashSecret } from "./core/session-token.js"
import {
  issueServiceToken,
  serviceTokenWorkspace,
} from "./core/service-token.js"
import { ServiceTokensRepository } from "./service-tokens.repository.js"

@Injectable()
export class ServiceTokensService {
  constructor(
    private readonly repository: ServiceTokensRepository,
    private readonly workspaces: WorkspacesService,
    private readonly scopes: TenantScopes,
    private readonly cursors: CursorCodec
  ) {}

  async list(workspaceId: string, userId: string, page: PageRequest) {
    await this.workspaces.requirePermission(
      workspaceId,
      userId,
      "service_token:manage"
    )
    const result = await this.cursors.read(
      ["service-tokens", workspaceId],
      page,
      (keyset) => this.repository.list(workspaceId, keyset),
      (row) => [row.cursorAt, row.id]
    )
    return { items: result.rows.map(present), nextCursor: result.nextCursor }
  }
  /**
   * Issues a token (`service_token:manage`, `admin` and above) on a plan
   * with the `service_tokens` feature. The secret is returned this once and
   * only its hash is stored. A token issued before a downgrade keeps working
   * until it expires or is revoked; a new one needs the feature.
   */
  async create(workspaceId: string, userId: string, input: CreateServiceToken) {
    await this.workspaces.requirePermission(
      workspaceId,
      userId,
      "service_token:manage"
    )
    await this.workspaces.assertFeature(workspaceId, "service_tokens")
    const issued = issueServiceToken(workspaceId)
    const row = await this.repository.insert({
      workspaceId,
      name: input.name,
      secretHash: issued.hash,
      scopes: input.scopes,
      createdBy: userId,
      expiresAt: new Date(Date.now() + input.expires_in_days * 86400000),
    })
    return { ...present(row), token: issued.secret }
  }
  async revoke(workspaceId: string, userId: string, tokenId: string) {
    await this.workspaces.requirePermission(
      workspaceId,
      userId,
      "service_token:manage"
    )
    if (!(await this.repository.revoke(workspaceId, tokenId, userId)))
      throw Problems.notFound("Service token not found.")
  }
  async authenticate(secret: string): Promise<ServiceTokenActor | null> {
    const workspaceId = serviceTokenWorkspace(secret)
    if (!workspaceId) return null
    return this.scopes.run({ workspaceId }, async () => {
      const row = await this.repository.authenticate(
        workspaceId,
        hashSecret(secret)
      )
      if (
        !row ||
        row.scopes.some((scope) => !SERVICE_TOKEN_SCOPE.includes(scope))
      )
        return null
      return {
        kind: "service_token",
        tokenId: row.id,
        workspaceId,
        scopes: row.scopes,
      }
    })
  }
}

function present(
  row: Awaited<ReturnType<ServiceTokensRepository["insert"]>>
): ServiceToken {
  return {
    id: uuidToId(row.id, ID_PREFIXES.serviceToken),
    name: row.name,
    scopes: row.scopes,
    created_at: row.createdAt.toISOString(),
    expires_at: row.expiresAt.toISOString(),
    revoked_at: row.revokedAt?.toISOString() ?? null,
    last_used_at: row.lastUsedAt?.toISOString() ?? null,
  }
}
