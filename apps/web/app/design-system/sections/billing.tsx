"use client"

import { BillingView } from "@/features/billing/components/billing-view"
import {
  cancellingBilling,
  endedBilling,
  failedRenewalBilling,
  freeBilling,
  proBilling,
  unconfiguredBilling,
} from "@/features/billing/fixtures"

import { GallerySection, Specimen, SpecimenGrid } from "../gallery-kit"
import { noop } from "../samples"

/**
 * Settings → Billing in each state it draws (scope 06): the owner's offer on
 * Free and portal on Pro, a subscription running out or failing to renew,
 * the page as anyone else reads it, a product with no checkout yet, the
 * return from checkout — finishing, then delayed — and from another
 * Workspace's, the moment a hosted page opens, and a page that did not.
 */
export function BillingSection() {
  return (
    <GallerySection
      id="billing"
      title="Billing"
      description="The plan and its subscription for every member; for the owner, Pro to buy from Free, monthly or yearly, and the provider's portal once there is one. The upgrade is ink: the top bar keeps the screen's one brand-coloured action. Back from checkout, the page waits for the provider's word rather than the redirect."
    >
      <SpecimenGrid>
        <Specimen
          title="The owner, on Free"
          note="Pro offered, monthly or yearly"
        >
          <BillingView
            billing={freeBilling}
            canManage
            status="idle"
            interval="month"
            onIntervalChange={noop}
            onUpgrade={noop}
            onManage={noop}
            failure={null}
          />
        </Specimen>
        <Specimen title="The owner, on Pro" note="Renewing; the portal opens">
          <BillingView
            billing={proBilling}
            canManage
            status="idle"
            interval="month"
            onIntervalChange={noop}
            onUpgrade={noop}
            onManage={noop}
            failure={null}
          />
        </Specimen>
        <Specimen
          title="Cancelled, still paid"
          note="Ends at the period's end, and says so"
        >
          <BillingView
            billing={cancellingBilling}
            canManage
            status="idle"
            interval="year"
            onIntervalChange={noop}
            onUpgrade={noop}
            onManage={noop}
            failure={null}
          />
        </Specimen>
        <Specimen
          title="A renewal failed"
          note="Pro holds through the grace period; the portal fixes it"
        >
          <BillingView
            billing={failedRenewalBilling}
            canManage
            status="idle"
            interval="month"
            onIntervalChange={noop}
            onUpgrade={noop}
            onManage={noop}
            failure={null}
          />
        </Specimen>
        <Specimen title="Anyone but the owner" note="Read only, and who to ask">
          <BillingView
            billing={proBilling}
            canManage={false}
            status="idle"
            interval="month"
            onIntervalChange={noop}
            onUpgrade={noop}
            onManage={noop}
            failure={null}
          />
        </Specimen>
        <Specimen
          title="No checkout yet, the owner"
          note="Nothing to buy, and the way to reach us"
        >
          <BillingView
            billing={unconfiguredBilling}
            canManage
            status="idle"
            interval="month"
            onIntervalChange={noop}
            onUpgrade={noop}
            onManage={noop}
            failure={null}
          />
        </Specimen>
        <Specimen
          title="No checkout yet, anyone else"
          note="The same, and whom to ask"
        >
          <BillingView
            billing={unconfiguredBilling}
            canManage={false}
            status="idle"
            interval="month"
            onIntervalChange={noop}
            onUpgrade={noop}
            onManage={noop}
            failure={null}
          />
        </Specimen>
      </SpecimenGrid>
      <SpecimenGrid>
        <Specimen
          title="Back from checkout"
          note="Busy while the page waits for the webhook"
        >
          <BillingView
            billing={freeBilling}
            canManage
            status="finishing"
            interval="month"
            onIntervalChange={noop}
            onUpgrade={noop}
            onManage={noop}
            failure={null}
          />
        </Specimen>
        <Specimen
          title="Still not confirmed"
          note="After a minute: no second checkout while the first may land"
        >
          <BillingView
            billing={freeBilling}
            canManage
            status="delayed"
            interval="year"
            onIntervalChange={noop}
            onUpgrade={noop}
            onManage={noop}
            failure={null}
          />
        </Specimen>
        <Specimen
          title="Back from another workspace's checkout"
          note="Said plainly; this workspace's plan as usual"
        >
          <BillingView
            billing={freeBilling}
            canManage
            status="elsewhere"
            interval="month"
            onIntervalChange={noop}
            onUpgrade={noop}
            onManage={noop}
            failure={null}
          />
        </Specimen>
        <Specimen
          title="Opening checkout"
          note="Both actions held while the browser leaves"
        >
          <BillingView
            billing={endedBilling}
            canManage
            status="checkout"
            interval="month"
            onIntervalChange={noop}
            onUpgrade={noop}
            onManage={noop}
            failure={null}
          />
        </Specimen>
        <Specimen title="Opening the portal" note="Held the same way">
          <BillingView
            billing={proBilling}
            canManage
            status="portal"
            interval="month"
            onIntervalChange={noop}
            onUpgrade={noop}
            onManage={noop}
            failure={null}
          />
        </Specimen>
        <Specimen
          title="Checkout did not open"
          note="The API's sentence, announced above the plan"
        >
          <BillingView
            billing={freeBilling}
            canManage
            status="idle"
            interval="month"
            onIntervalChange={noop}
            onUpgrade={noop}
            onManage={noop}
            failure="The payment provider could not start a checkout. Try again in a minute."
          />
        </Specimen>
      </SpecimenGrid>
    </GallerySection>
  )
}
