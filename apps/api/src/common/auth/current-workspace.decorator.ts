import { createParamDecorator, type ExecutionContext } from "@nestjs/common"
import type { Request } from "express"

import { Problems } from "../problems/problem.exception.js"
import { getWorkspaceContext } from "../tenant/tenant.storage.js"
import type { WorkspaceContext } from "../tenant/workspace-context.js"

/**
 * The Workspace this request is scoped to, as `AccessGuard` resolved it from
 * the path's `:workspaceId` or the one item id a flat route carries.
 *
 * Controllers use it to read ids and the caller's role. Services read
 * `workspace()` from `common/tenant` instead, so they need no parameter
 * passed down through every call.
 */
export const CurrentWorkspace = createParamDecorator(
  (_data: unknown, context: ExecutionContext): WorkspaceContext => {
    const workspace = getWorkspaceContext(
      context.switchToHttp().getRequest<Request>()
    )
    if (!workspace) {
      throw Problems.internal(
        new Error(
          "@CurrentWorkspace() on a route with no :workspaceId or item id parameter"
        )
      )
    }
    return workspace
  }
)
