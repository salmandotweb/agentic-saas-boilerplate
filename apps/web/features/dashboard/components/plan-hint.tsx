import type { MemberRole } from "@acme/shared"
import Link from "next/link"

import { roleAllows } from "@/lib/roles"
import { SETTINGS_ROUTES } from "@/lib/routes"

/**
 * The line under the dashboard's Plan tile: the way to Settings → Billing
 * for whoever may manage it (the owner), and who does for anyone else.
 * Underlined at rest, so it reads as the way there rather than as a caption.
 */
export function PlanHint({ role }: { role: MemberRole }) {
  return roleAllows(role, "manageBilling") ? (
    <Link
      href={SETTINGS_ROUTES.billing}
      className="text-primary underline underline-offset-4"
    >
      Manage it in Billing
    </Link>
  ) : (
    "The owner manages billing"
  )
}
