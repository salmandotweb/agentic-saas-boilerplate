/**
 * The scheduled clean-ups' own tuning (architecture 06 § Scheduled work).
 * Each clean-up's limits and cadence sit with the feature it cleans up after
 * — `chatConfig.sweep`, `apiConfig.idempotencyPrune` — and what they share is
 * here. Config, not env (ADR-007).
 */
export const maintenanceConfig = {
  /**
   * How many Workspace ids one `acme_private` lookup returns: a run pages
   * through them, the last id of a page the start of the next.
   */
  workspacePage: 200,
} as const
