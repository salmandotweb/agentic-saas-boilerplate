import type { Db } from "../../database/database.types.js"

/**
 * The seam between Workspaces and the User's preferences: accepting an
 * invitation makes the joined Workspace the User's `last_workspace_id`
 * (scope 02), but `user_preferences` is written by `modules/auth` until a
 * `users` module exists (registry), and `AuthModule` already imports
 * `WorkspacesModule`. So Workspaces depends on this token and interface
 * rather than on `AuthService`.
 */
export const PREFERENCES_WRITER = Symbol("PREFERENCES_WRITER")

export interface PreferencesWriter {
  /**
   * Makes `workspaceId` the Workspace the User's next sign-in reopens, on the
   * caller's transaction.
   */
  rememberWorkspace(userId: string, workspaceId: string, db: Db): Promise<void>
}
