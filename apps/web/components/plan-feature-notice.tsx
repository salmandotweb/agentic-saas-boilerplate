import type { MemberRole } from "@acme/shared"
import {
  type Feature,
  PLAN_FEATURES,
  PLAN_ORDER,
} from "@acme/shared/constants/plans"
import { Button } from "@acme/ui/components/button"
import { EmptyState } from "@acme/ui/components/empty-state"
import { LockIcon } from "lucide-react"
import Link from "next/link"

import { ConceptLink } from "@/components/concept-link"
import { humanizeState } from "@/components/formatters"
import { roleAllows, whoMay } from "@/lib/roles"
import { SETTINGS_ROUTES } from "@/lib/routes"

/** The notice's title for each plan feature, given the plan that has it. */
const FEATURE_TITLES: Readonly<Record<Feature, (plan: string) => string>> = {
  audit_log: (plan) => `The audit log comes with ${plan}`,
  service_tokens: (plan) => `Service tokens come with ${plan}`,
}

/** The first plan, in `PLAN_ORDER`, that includes `feature`. */
export function firstPlanWith(feature: Feature) {
  return PLAN_ORDER.find((plan) => PLAN_FEATURES[plan].includes(feature))
}

/**
 * A page whose feature the Workspace's plan leaves out (scope 06): it names
 * the plan that has it, from the shared plan table, and sends the owner to
 * Billing; anyone else is told who can. The API refuses the feature's
 * requests either way (`403 feature_not_available`); this decides only what
 * the page shows instead of an error.
 */
export function PlanFeatureNotice({
  feature,
  role,
}: {
  feature: Feature
  role: MemberRole
}) {
  const plan = firstPlanWith(feature)
  const canUpgrade = roleAllows(role, "manageBilling")
  return (
    <EmptyState
      icon={<LockIcon />}
      title={FEATURE_TITLES[feature](
        plan ? humanizeState(plan) : "a paid plan"
      )}
      description={
        canUpgrade
          ? "Upgrade this workspace to turn it on."
          : `Ask ${whoMay("manageBilling")} to upgrade this workspace.`
      }
      action={
        canUpgrade ? (
          <Button size="sm" render={<Link href={SETTINGS_ROUTES.billing} />}>
            See plans
          </Button>
        ) : null
      }
    >
      <ConceptLink slug="concepts/plan" />
    </EmptyState>
  )
}
