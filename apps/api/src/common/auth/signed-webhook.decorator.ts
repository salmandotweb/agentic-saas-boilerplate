import { applyDecorators, SetMetadata } from "@nestjs/common"

import { Auth } from "./auth.decorator.js"

export const SIGNED_WEBHOOK_KEY = "acme:signed-webhook"

/**
 * A provider's webhook: a `public` route called server to server, never by
 * a browser (architecture 07 § CSRF; architecture 11 § The webhook). It
 * carries neither an `Origin` nor the browser marker, so `AccessGuard` asks
 * it for neither, and it acts for no caller, so no cookie or bearer is read.
 * What authenticates it is the provider's signature over the raw body, which
 * the handler verifies before it reads anything else — so put it only on a
 * route whose handler does, and never on one a browser calls.
 */
export const SignedWebhook = () =>
  applyDecorators(Auth("public"), SetMetadata(SIGNED_WEBHOOK_KEY, true))
