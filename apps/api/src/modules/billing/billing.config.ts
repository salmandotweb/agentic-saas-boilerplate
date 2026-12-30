/**
 * Billing's tuning (architecture 11, ADR-011). The same in every deployment
 * of this code, so config rather than env: what does differ — the API key,
 * the webhook's secret, the provider's origin and the two Pro products — is
 * read from `config/env.ts`.
 */
export const billingConfig = {
  /**
   * The provider's hosted pages — checkout and the customer portal — are on
   * its own domain. The web assigns a link the API answers with to
   * `window.location`, so one naming any other host is refused rather than
   * handed on.
   */
  hostedPagesDomain: "dodopayments.com",
  /**
   * Settings → Billing on the web (registry, Web routes), where both hosted
   * pages send the owner back. A checkout returns with `?checkout=done` and
   * `&workspace=` the `ws_` id it was for: the page waits for the webhook
   * rather than believe the return, and only in that Workspace — an owner
   * of two may have switched to the other meanwhile.
   */
  returnPath: "/settings/billing",
  checkoutReturnQuery: { checkout: "done" },
  checkoutReturnWorkspaceParam: "workspace",
  /**
   * How far a webhook's `webhook-timestamp` may be from now, either way, in
   * seconds: the Standard Webhooks tolerance, which turns a captured delivery
   * into one that cannot be replayed five minutes later.
   */
  webhookToleranceSeconds: 5 * 60,
  // The webhook's body limit is `RAW_BODY_ROUTES`' (`common/body-parsers.ts`),
  // where its raw reader is registered: past it the body is refused `413`
  // before a byte of it is verified.
  /** The longest `webhook-*` header value read while verifying. */
  webhookHeaderMaxLength: 2_048,
  /** An event's `type`, as stored: `subscription.active` and its kin. */
  eventTypeMaxLength: 100,
  /** `statement_timeout` of the transaction the worker applies an event in. */
  applyStatementTimeoutMs: 10_000,
} as const
