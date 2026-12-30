import { Module, type Type } from "@nestjs/common"

import { AiProvidersModule } from "../ai/ai-providers.module.js"
import { ProjectsRepository } from "../projects/projects.repository.js"
import { WorkspacesRepository } from "../workspaces/workspaces.repository.js"
import { ChatProcessor } from "./chat.processor.js"
import { MessageChunksRepository } from "./message-chunks.repository.js"
import { MessagesRepository } from "./messages.repository.js"
import { CHAT_TOOLS, type ChatTool } from "./tools/chat-tool.js"
import { ListProjectsTool } from "./tools/list-projects.tool.js"
import { ChatToolRegistry } from "./tools/tool-registry.js"

/**
 * The tools chat's model may call (scope 11). Add a tool's class here, and
 * whatever repository it reads to the module's providers.
 */
const CHAT_TOOL_CLASSES: Type<ChatTool>[] = [ListProjectsTool]

/**
 * The worker's side of chat: the `chat` queue's processor, the model
 * providers it calls and the tools its model may use. Imported by
 * `worker.module.ts` and by nothing else, so the HTTP process holds no
 * provider key and drains no queue.
 */
@Module({
  imports: [AiProvidersModule],
  providers: [
    ChatProcessor,
    MessagesRepository,
    MessageChunksRepository,
    // The tools' reads, and the membership each call is checked against.
    ProjectsRepository,
    WorkspacesRepository,
    ...CHAT_TOOL_CLASSES,
    {
      provide: CHAT_TOOLS,
      inject: CHAT_TOOL_CLASSES,
      useFactory: (...tools: ChatTool[]) => tools,
    },
    ChatToolRegistry,
  ],
})
export class ChatWorkerModule {}
