import { newUuid } from "@acme/shared/types/ids"
import {
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core"

import { aiGenerationStateEnum } from "./enums.js"
import { users } from "./users.js"
import { workspaces } from "./workspaces.js"

/**
 * AI generations (scope 07, ADR-010): a prompt a Member sent to a model, run
 * in the worker, and what came back. `queued` until the worker claims it,
 * `running` while the provider streams, then `succeeded` with its output and
 * usage, or `failed` with a reason a reader can act on — never to move again.
 */
export const aiGenerations = pgTable(
  "ai_generations",
  {
    id: uuid().primaryKey().$defaultFn(newUuid),
    workspaceId: uuid().notNull(),
    /** Set to null when the account that asked is deleted. */
    createdBy: uuid(),
    /** The `provider:model` binding it runs on (`@acme/shared/constants/models`). */
    model: text().notNull(),
    prompt: text().notNull(),
    /** The model's answer; null until the generation succeeds. */
    output: text(),
    state: aiGenerationStateEnum().notNull().default("queued"),
    /** Why it failed, in words a reader can act on; null otherwise. */
    failure: text(),
    inputTokens: integer(),
    outputTokens: integer(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** When it succeeded or failed. */
    completedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "ai_generations_workspace_id_fkey",
      columns: [table.workspaceId],
      foreignColumns: [workspaces.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "ai_generations_created_by_fkey",
      columns: [table.createdBy],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    // The list, newest first, and the month's count for the plan limit.
    index("ai_generations_workspace_id_created_at_idx").on(
      table.workspaceId,
      table.createdAt.desc(),
      table.id.desc()
    ),
  ]
)

export type AiGenerationRow = typeof aiGenerations.$inferSelect
export type NewAiGenerationRow = typeof aiGenerations.$inferInsert
