"use client"

import {
  type Billing,
  type BillingRedirect,
  billingRedirectSchema,
  type CreateCheckout,
} from "@acme/shared/schemas"
import { queryOptions, useMutation, useQuery } from "@tanstack/react-query"

import { apiData } from "@/lib/api"

import { billingConfig } from "../billing-state"
import { readBilling } from "../read"

/**
 * Settings → Billing's data (scope 06): the plan and its subscription,
 * which the page reads on the server and asks for again every
 * `billingConfig.pollMs` while a checkout finishes; and the owner's two
 * hosted pages, each a write that answers a link on the provider's domain,
 * which the browser then follows.
 */

export const billingKeys = {
  all: ["billing"] as const,
  detail: (workspaceId: string) =>
    [...billingKeys.all, "detail", workspaceId] as const,
}

export function billingOptions(workspaceId: string) {
  return queryOptions({
    queryKey: billingKeys.detail(workspaceId),
    queryFn: ({ signal }) => readBilling(workspaceId, { signal }),
  })
}

/**
 * How a return from checkout waits on the billing: `stillWaiting` reads the
 * latest answer and says whether the provider's webhook is still to come,
 * and `poll` whether to keep asking on a timer.
 */
export interface BillingWait {
  stillWaiting: (billing: Billing) => boolean
  poll: boolean
}

/**
 * The billing, seeded with the page's server read. While `wait` says the
 * webhook is still to come, it is asked for again whenever the owner comes
 * back to the tab — the app's queries otherwise never refetch on focus —
 * and, while it polls, every `billingConfig.pollMs`, a hidden tab included.
 */
export function useBilling(
  workspaceId: string,
  initialData: Billing,
  wait: BillingWait | null
) {
  const waiting = (data: Billing | undefined) =>
    wait !== null && wait.stillWaiting(data ?? initialData)
  return useQuery({
    ...billingOptions(workspaceId),
    initialData,
    refetchInterval: (query) =>
      wait?.poll && waiting(query.state.data) ? billingConfig.pollMs : false,
    refetchIntervalInBackground: true,
    refetchOnWindowFocus: (query) =>
      waiting(query.state.data) ? "always" : false,
  })
}

/**
 * Leaves for a hosted page. The link is read against the shared schema —
 * `https:` only — before the browser is sent to it.
 */
function follow(redirect: BillingRedirect): void {
  window.location.assign(billingRedirectSchema.parse(redirect).url)
}

/** `POST …/billing/checkout`: a hosted checkout for Pro, then on to it. */
export function useStartCheckout(workspaceId: string) {
  return useMutation({
    mutationFn: (body: CreateCheckout) =>
      apiData<BillingRedirect>(`/workspaces/${workspaceId}/billing/checkout`, {
        method: "POST",
        body,
      }),
    onSuccess: follow,
  })
}

/** `POST …/billing/portal`: the provider's customer portal, then on to it. */
export function useOpenPortal(workspaceId: string) {
  return useMutation({
    mutationFn: () =>
      apiData<BillingRedirect>(`/workspaces/${workspaceId}/billing/portal`, {
        method: "POST",
      }),
    onSuccess: follow,
  })
}
