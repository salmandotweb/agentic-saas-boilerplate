import { buttonVariants } from "@acme/ui/components/button"
import Link from "next/link"

import { whoMay } from "@/lib/roles"
import { SETTINGS_ROUTES } from "@/lib/routes"

/**
 * A `403 forbidden` as a reader meets it (scope 08: a 403 names the role
 * required and who can grant it). The API's sentence names the role —
 * `AccessGuard` writes "Only admins and the owner can do this. You're a
 * viewer." — and the link names who can grant it, "Ask an admin or the
 * owner" (`whoMay("manageMembers")`, the roles that change roles), and opens
 * the Members page, which every Member may read and which lists each of
 * them. The sentence stands alone so it keeps to two lines on a phone.
 */
export function RoleRefusal({ refusal }: { refusal: string }) {
  return (
    <div data-slot="role-refusal" className="flex flex-col items-start gap-3">
      <p className="max-w-prose type-body text-muted-foreground">{refusal}</p>
      <Link
        href={SETTINGS_ROUTES.members}
        className={buttonVariants({ variant: "outline", size: "sm" })}
      >
        Ask {whoMay("manageMembers")}
      </Link>
    </div>
  )
}
