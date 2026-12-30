import { Injectable } from "@nestjs/common"

import type { Db } from "../../database/database.types.js"
import { AuthRepository } from "./auth.repository.js"
import type { PreferencesWriter } from "./preferences-writer.js"

/** Writes `user_preferences` for callers outside `modules/auth`. */
@Injectable()
export class PreferencesWriterService implements PreferencesWriter {
  constructor(private readonly repository: AuthRepository) {}

  async rememberWorkspace(
    userId: string,
    workspaceId: string,
    db: Db
  ): Promise<void> {
    await this.repository.upsertPreferences(
      userId,
      { lastWorkspaceId: workspaceId },
      db
    )
  }
}
