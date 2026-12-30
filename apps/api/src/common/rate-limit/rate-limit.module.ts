import { Module } from "@nestjs/common"

import { AuthModule } from "../../modules/auth/auth.module.js"
import { RateLimitStorageRepository } from "./rate-limit-storage.repository.js"
import { RateLimitGuard } from "./rate-limit.guard.js"

@Module({
  imports: [AuthModule],
  providers: [RateLimitStorageRepository, RateLimitGuard],
  exports: [RateLimitStorageRepository, RateLimitGuard],
})
export class RateLimitModule {}
