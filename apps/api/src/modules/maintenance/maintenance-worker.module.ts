import { Module } from "@nestjs/common"

import { IdempotencyRepository } from "../../common/idempotency/idempotency.repository.js"
import { AuthRepository } from "../auth/auth.repository.js"
import { MessageChunksRepository } from "../chat/message-chunks.repository.js"
import { MessagesRepository } from "../chat/messages.repository.js"
import { StuckRepliesService } from "../chat/stuck-replies.service.js"
import { MaintenanceProcessor } from "./maintenance.processor.js"
import { MaintenanceRepository } from "./maintenance.repository.js"
import { MaintenanceSchedules } from "./maintenance.schedules.js"

/**
 * The worker's scheduled clean-ups (architecture 06 § Scheduled work): the
 * `maintenance` queue's processor, the schedules that feed it, and the
 * repositories its three jobs work through — chat's, for the replies nobody
 * is writing, `common`'s `IdempotencyRepository`, for the stored answers
 * past their expiry, and `AuthRepository`, for the sessions, tokens, OAuth
 * states and sign-in failures past theirs. The auth repository is provided
 * here on its own: `AuthModule` is the HTTP feature, with its controllers,
 * and the worker loads none of it. Imported by `worker.module.ts` and by
 * nothing else, so the HTTP process neither schedules a clean-up nor runs
 * one.
 */
@Module({
  providers: [
    MaintenanceProcessor,
    MaintenanceSchedules,
    MaintenanceRepository,
    StuckRepliesService,
    MessagesRepository,
    MessageChunksRepository,
    IdempotencyRepository,
    AuthRepository,
  ],
})
export class MaintenanceWorkerModule {}
