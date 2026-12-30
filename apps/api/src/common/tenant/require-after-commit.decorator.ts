import { SetMetadata } from "@nestjs/common"
export const REQUIRE_AFTER_COMMIT_KEY = "acme:require-after-commit"
/** A queue-only mutation has no durable tenant row to represent a lost enqueue. */
export const RequireAfterCommit = () =>
  SetMetadata(REQUIRE_AFTER_COMMIT_KEY, true)
