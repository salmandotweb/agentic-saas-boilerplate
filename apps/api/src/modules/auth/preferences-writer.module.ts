import { Module } from "@nestjs/common"

import { AuthRepository } from "./auth.repository.js"
import { PREFERENCES_WRITER } from "./preferences-writer.js"
import { PreferencesWriterService } from "./preferences-writer.service.js"

/**
 * Provides the `PREFERENCES_WRITER` port on its own, importing nothing, so
 * `WorkspacesModule` can set `last_workspace_id` when an invitation is
 * accepted without importing `AuthModule`, which imports it.
 * `AuthRepository` is stateless over the database, so providing it here as
 * well costs nothing.
 */
@Module({
  providers: [
    AuthRepository,
    PreferencesWriterService,
    { provide: PREFERENCES_WRITER, useClass: PreferencesWriterService },
  ],
  exports: [PREFERENCES_WRITER],
})
export class PreferencesWriterModule {}
