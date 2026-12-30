import { SetMetadata } from "@nestjs/common"

/** A stream opens short TenantScopes itself; it must never pin a transaction. */
export const TENANT_STREAM_KEY = "acme:tenant-stream"
export const TenantStream = () => SetMetadata(TENANT_STREAM_KEY, true)
