import type { ServiceTokenScope } from "@acme/shared/schemas"
import { Problems } from "../problems/problem.exception.js"
import { TenantStorage } from "../tenant/tenant.storage.js"

/** Domain authorization for a machine request, independent of controller metadata. */
export function requireTokenPermission(
  workspaceId: string,
  scope: ServiceTokenScope
) {
  const actor = TenantStorage.current()?.context?.actor
  if (
    !actor ||
    actor.kind !== "service_token" ||
    actor.workspaceId !== workspaceId ||
    !actor.scopes.includes(scope)
  )
    throw Problems.forbidden(
      "This token does not have the required permission."
    )
  return actor
}
