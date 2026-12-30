"use client"

import {
  BILLING_INTERVAL,
  type BillingInterval,
} from "@acme/shared/constants/enums"
import type { Billing } from "@acme/shared/schemas"
import { Badge } from "@acme/ui/components/badge"
import { Button } from "@acme/ui/components/button"
import { Label } from "@acme/ui/components/label"
import { RadioGroup, RadioGroupItem } from "@acme/ui/components/radio-group"

import { SettingsField, SettingsSection } from "@/components/settings-section"
import { SupportLink } from "@/components/support-link"
import { Timestamp } from "@/components/timestamp"
import { FormFailure, FormNotice } from "@/features/auth/components/auth-form"
import { planCopy, proIntervalCopy } from "@/features/marketing/content"
import { whoMay } from "@/lib/roles"

import { billingDetails, ownerOffer } from "../billing-state"

/**
 * Where the page stands with the payment provider: `idle`; opening its
 * `checkout` or its `portal` — the browser is about to leave for it;
 * `finishing` a checkout, back from the provider and waiting for its
 * webhook; `delayed`, when that has taken longer than the page waits,
 * which offers no second checkout while the first may still land; or
 * `elsewhere`: back from a checkout for another Workspace than this one.
 */
export type BillingViewStatus =
  "idle" | "checkout" | "portal" | "finishing" | "delayed" | "elsewhere"

/**
 * Settings → Billing, drawn from `GET …/billing` alone (scope 06): the plan
 * and where its subscription stands, for every Member; for the owner, Pro to
 * buy — monthly or yearly — from Free, or the provider's portal once there is
 * a subscription to manage. The plan changes only when the provider's
 * webhook says so (ADR-011), so a return from checkout waits here, polling,
 * rather than claiming the upgrade.
 *
 * Its one action at a time is ink: the top bar's `New project` is the
 * screen's one brand-coloured action (ADR-008).
 */
export function BillingView({
  billing,
  canManage,
  status,
  interval,
  onIntervalChange,
  onUpgrade,
  onManage,
  failure = null,
}: {
  billing: Billing
  /** The owner (`manageBilling`); anyone else reads the page. */
  canManage: boolean
  status: BillingViewStatus
  /** The interval the owner has chosen for Pro. */
  interval: BillingInterval
  onIntervalChange: (interval: BillingInterval) => void
  onUpgrade: () => void
  onManage: () => void
  /** Why the last checkout or portal did not open, in the API's words. */
  failure?: string | null
}) {
  const details = billingDetails(billing)
  const offer = canManage
    ? ownerOffer(billing)
    : { upgrade: false, manage: false }
  const leaving = status === "checkout" || status === "portal"
  const finishing = status === "finishing"
  // What to do next is the owner's to hear; anyone else is told whom to ask.
  // An Enterprise plan changes only through us, as every plan does where
  // there is no checkout to sell one, so those sentences are the way to
  // reach us.
  const askOwner = `Ask ${whoMay("manageBilling")} to change the plan.`
  const note = !billing.configured ? (
    canManage ? (
      <>
        Upgrades aren&apos;t available yet.{" "}
        <SupportLink>Contact us</SupportLink> to change your plan.
      </>
    ) : (
      `Upgrades aren't available yet. ${askOwner}`
    )
  ) : !canManage ? (
    askOwner
  ) : billing.plan === "enterprise" ? (
    <>
      Enterprise is set by contract. <SupportLink>Contact us</SupportLink> to
      change it.
    </>
  ) : (
    details.note
  )

  return (
    <div className="flex flex-col gap-8" aria-busy={leaving || finishing}>
      <FormFailure failure={failure} />
      {status === "delayed" ? (
        <FormNotice notice="Your payment isn't confirmed yet. This page checks again when you come back to it." />
      ) : null}
      {status === "elsewhere" ? (
        <FormNotice notice="That checkout was for another workspace. Switch to it to see its plan." />
      ) : null}

      <SettingsSection
        title="Plan"
        description="This workspace's plan and its subscription."
        footer={
          offer.manage ? (
            <>
              {/* What the button leads to: nothing on this page says where
                  an invoice or the way to cancel is. */}
              <p className="mr-auto type-body text-muted-foreground">
                Invoices, payment method and cancelling are in Manage billing.
              </p>
              <Button
                type="button"
                variant={offer.upgrade ? "outline" : "default"}
                disabled={leaving}
                onClick={onManage}
              >
                {status === "portal" ? "Opening billing…" : "Manage billing"}
              </Button>
            </>
          ) : undefined
        }
      >
        <SettingsField label="Plan">
          <Badge variant="mono">{planCopy[billing.plan].name}</Badge>
        </SettingsField>
        {details.status ? (
          <SettingsField label="Status">
            <Badge variant={details.status.tone}>{details.status.label}</Badge>
          </SettingsField>
        ) : null}
        {details.interval ? (
          <SettingsField label="Billed">
            <p className="text-sm">{details.interval}</p>
          </SettingsField>
        ) : null}
        {details.period ? (
          <SettingsField label={details.period.label}>
            <p className="text-sm">
              <Timestamp iso={details.period.iso} />
            </p>
          </SettingsField>
        ) : null}
        {note ? (
          <p
            role={billing.configured ? undefined : "status"}
            className="py-4 type-body text-muted-foreground"
          >
            {note}
          </p>
        ) : null}
      </SettingsSection>

      {finishing ? (
        <SettingsSection
          title="Finishing your upgrade…"
          description="This takes a few seconds once your payment goes through."
        >
          <p role="status" className="py-4 type-body text-muted-foreground">
            This page switches to Pro as soon as the payment is confirmed.
          </p>
        </SettingsSection>
      ) : offer.upgrade && status !== "delayed" ? (
        <SettingsSection
          title="Upgrade to Pro"
          description={planCopy.pro.summary}
          footer={
            <Button type="button" disabled={leaving} onClick={onUpgrade}>
              {status === "checkout" ? "Opening checkout…" : "Upgrade to Pro"}
            </Button>
          }
        >
          <SettingsField
            label="Pay"
            description="You'll see the final amount before you pay."
          >
            <RadioGroup
              aria-label="How often to pay"
              value={interval}
              onValueChange={(next) =>
                onIntervalChange(next as BillingInterval)
              }
              className="flex flex-col gap-3"
            >
              {BILLING_INTERVAL.map((choice) => (
                <Label key={choice} className="font-normal">
                  <RadioGroupItem value={choice} disabled={leaving} />
                  <span className="text-foreground">
                    {proIntervalCopy[choice].label}
                  </span>
                  <span className="text-muted-foreground">
                    {proIntervalCopy[choice].price}{" "}
                    {proIntervalCopy[choice].cadence}
                  </span>
                </Label>
              ))}
            </RadioGroup>
          </SettingsField>
        </SettingsSection>
      ) : null}
    </div>
  )
}
