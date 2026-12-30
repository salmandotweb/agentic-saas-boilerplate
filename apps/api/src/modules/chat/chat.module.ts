import { Module } from "@nestjs/common"

import { IdempotencyModule } from "../../common/idempotency/idempotency.module.js"
import { ProviderAvailabilityModule } from "../ai/provider-availability.module.js"
import { AuditModule } from "../audit/audit.module.js"
import { WorkspacesModule } from "../workspaces/workspaces.module.js"
import { ConversationsController } from "./conversations.controller.js"
import { ConversationsRepository } from "./conversations.repository.js"
import { ConversationsService } from "./conversations.service.js"
import { MessageChunksRepository } from "./message-chunks.repository.js"
import { MessagesController } from "./messages.controller.js"
import { MessagesRepository } from "./messages.repository.js"
import { MessagesService } from "./messages.service.js"
import { ReplyStreamService } from "./reply-stream.service.js"

/**
 * The HTTP side of chat (scope 11): conversations, their messages and a
 * reply's stream. It holds no model provider — a reply is written by the
 * worker (`chat-worker.module.ts`, ADR-010) — only the list of providers
 * this deployment's workers can reach, to refuse what none could run.
 */
@Module({
  imports: [
    WorkspacesModule,
    AuditModule,
    IdempotencyModule,
    ProviderAvailabilityModule,
  ],
  controllers: [ConversationsController, MessagesController],
  providers: [
    ConversationsRepository,
    ConversationsService,
    MessagesRepository,
    MessageChunksRepository,
    MessagesService,
    ReplyStreamService,
  ],
})
export class ChatModule {}
