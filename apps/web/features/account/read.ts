import { MAX_PAGE_SIZE } from "@acme/shared/constants"
import type {
  AccountSession,
  LinkedIdentity,
  OAuthProviderAvailability,
} from "@acme/shared/schemas"

import { apiAll, apiData } from "@/lib/api"

/**
 * `/account/security`'s read (scope 01): the account's live sessions, whole —
 * at most `maxSessionsPerUser`, so one page. A plain function, so the page's
 * server read and the client's query share it; the server passes the
 * forwarded session cookie in `init`, the browser sends its own. Beside it,
 * the accounts linked for signing in and the providers this product offers:
 * the page reads both before it paints, so it knows whether there is a
 * Linked accounts section to draw at all.
 */

type ReadInit = { headers?: Record<string, string>; signal?: AbortSignal }

/** `GET /auth/sessions`, newest first, `current` marking this browser's. */
export async function readSessions(
  init: ReadInit = {}
): Promise<AccountSession[]> {
  const { data } = await apiAll<AccountSession>("/auth/sessions", {
    ...init,
    limit: MAX_PAGE_SIZE,
  })
  return data
}

/** `GET /auth/identities`: the provider accounts linked for signing in. */
export async function readIdentities(
  init: ReadInit = {}
): Promise<LinkedIdentity[]> {
  return apiData<LinkedIdentity[]>("/auth/identities", init)
}

/** `GET /auth/oauth/providers`: each provider, and whether it is on offer. */
export async function readOAuthProviders(
  init: ReadInit = {}
): Promise<OAuthProviderAvailability[]> {
  return apiData<OAuthProviderAvailability[]>("/auth/oauth/providers", init)
}
