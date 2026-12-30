/**
 * What a Workspace service token may do (architecture 02 § Service tokens).
 * Each route that accepts a token declares the one scope it needs with
 * `@TokenScope()`; nothing that manages people, billing or tokens takes one.
 */
export const SERVICE_TOKEN_SCOPE = ["projects:read", "projects:write"] as const
export type ServiceTokenScope = (typeof SERVICE_TOKEN_SCOPE)[number]

/** The lifetimes the create form offers; a token never lives longer. */
export const SERVICE_TOKEN_EXPIRY_DAYS = [30, 90, 365] as const
