import { SetMetadata } from "@nestjs/common"

import type { MemberRole } from "../../database/schema/enums.js"

export const ROLES_KEY = "acme:roles"

/**
 * The lowest Member role that may reach this route (architecture 02). `AccessGuard`
 * compares it with `atLeast`, so `@Roles("admin")` admits an `owner` and
 * refuses a `member`. A route without `@Roles` is the `viewer` floor:
 * being a Member of the Workspace is the read grant.
 *
 * This is the coarse gate. The fine one is `can(role, permission)` in
 * `modules/workspaces/core/roles.ts`, which the service applies: a decorator
 * says who may reach the handler, the domain says what the handler may do.
 */
export const Roles = (floor: MemberRole) => SetMetadata(ROLES_KEY, floor)
