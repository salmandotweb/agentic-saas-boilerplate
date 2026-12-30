import type { Billing } from "@acme/shared/schemas"

import { apiData } from "@/lib/api"

type ReadInit = { headers?: Record<string, string>; signal?: AbortSignal }

/**
 * `GET /workspaces/:workspaceId/billing` (scope 06): the Workspace's plan
 * and where its subscription stands, as the provider's webhooks last
 * reported it, for any Member. A plain function, so the page's server read
 * and the client's polling share it; the server passes the forwarded
 * session cookie in `init`, the browser sends its own.
 */
export function readBilling(
  workspaceId: string,
  init: ReadInit = {}
): Promise<Billing> {
  return apiData<Billing>(`/workspaces/${workspaceId}/billing`, init)
}
