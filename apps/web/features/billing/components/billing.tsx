"use client"

import type { BillingInterval } from "@acme/shared/constants/enums"
import type { Billing as BillingState } from "@acme/shared/schemas"
import { useRouter } from "next/navigation"
import { useEffect, useState } from "react"
import { toast } from "sonner"

import { problemDetail } from "@/features/auth/problem"
import { SETTINGS_ROUTES } from "@/lib/routes"

import {
  awaitsCheckout,
  billingConfig,
  type CheckoutReturn,
  checkoutOutcome,
} from "../billing-state"
import {
  useBilling,
  useOpenPortal,
  useStartCheckout,
} from "../hooks/use-billing"
import { BillingView, type BillingViewStatus } from "./billing-view"

/**
 * Settings → Billing as a container (scope 06): the page's server read,
 * kept fresh by React Query, and the owner's two hosted pages, each a
 * mutation that answers a link the browser then follows.
 *
 * Back from this Workspace's checkout (`returned`), the page does not
 * believe the return: it says it is finishing and asks `GET …/billing` again
 * every `billingConfig.pollMs` — in a hidden tab too — until the webhook has
 * moved the plan (ADR-011), then drops the return from the URL and refreshes
 * the route, so the shell's plan and limits follow. A subscription that ends
 * instead — its payment failed — ends the wait with the page as it now is.
 * Past `billingConfig.pollForMs` it asks once more and then says the payment
 * is not confirmed yet, offering no second checkout, and asks again each
 * time the owner comes back to the tab. A return from another Workspace's
 * checkout says so, and waits for nothing here.
 */
export function Billing({
  workspaceId,
  initial,
  canManage,
  returned,
}: {
  workspaceId: string
  initial: BillingState
  canManage: boolean
  /** Whose checkout the page was opened by the return of, if any. */
  returned: CheckoutReturn
}) {
  const router = useRouter()
  const [timedOut, setTimedOut] = useState(false)
  const [interval, setChosenInterval] = useState<BillingInterval>("month")
  const awaiting = awaitsCheckout(returned, initial)
  const query = useBilling(
    workspaceId,
    initial,
    awaiting
      ? {
          stillWaiting: (billing) =>
            checkoutOutcome(initial, billing) === "waiting",
          poll: !timedOut,
        }
      : null
  )
  const billing = query.data
  const outcome = awaiting ? checkoutOutcome(initial, billing) : null
  const { refetch } = query
  const checkout = useStartCheckout(workspaceId)
  const portal = useOpenPortal(workspaceId)

  useEffect(() => {
    if (outcome !== "waiting" || timedOut) return
    const timer = setTimeout(() => {
      // One last look before the page says it is taking a while.
      void refetch()
      setTimedOut(true)
    }, billingConfig.pollForMs)
    return () => clearTimeout(timer)
  }, [outcome, timedOut, refetch])

  useEffect(() => {
    if (outcome === "upgraded") {
      toast.success("This workspace is on Pro.")
      router.replace(SETTINGS_ROUTES.billing)
      router.refresh()
    } else if (outcome === "failed") {
      // Drop the return, so a reload does not wait for it again.
      router.replace(SETTINGS_ROUTES.billing)
    }
  }, [outcome, router])

  // Held once a link is in hand: the browser is on its way to it.
  const status: BillingViewStatus =
    checkout.isPending || checkout.isSuccess
      ? "checkout"
      : portal.isPending || portal.isSuccess
        ? "portal"
        : outcome === "waiting"
          ? timedOut
            ? "delayed"
            : "finishing"
          : returned === "other"
            ? "elsewhere"
            : "idle"
  const failure = checkout.error ?? portal.error

  return (
    <BillingView
      billing={billing}
      canManage={canManage}
      status={status}
      interval={interval}
      onIntervalChange={setChosenInterval}
      onUpgrade={() => {
        portal.reset()
        checkout.mutate({ plan: "pro", interval })
      }}
      onManage={() => {
        checkout.reset()
        portal.mutate()
      }}
      failure={failure ? problemDetail(failure) : null}
    />
  )
}
