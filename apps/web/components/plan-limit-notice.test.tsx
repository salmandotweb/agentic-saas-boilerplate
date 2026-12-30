import type { MemberRole, SessionEnvelope } from "@acme/shared"
import { MEMBER_ROLE } from "@acme/shared/constants/enums"
import type { PlanLimitReached } from "@acme/shared/types/problem"
import { render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { verifiedSessionFixture } from "@/features/auth/fixtures"
import { SessionProvider } from "@/hooks/use-session"

import { PlanLimitNotice } from "./plan-limit-notice"

/**
 * A `403 plan_limit_reached` where the action was refused (scope 06): the
 * limit and its count, what frees room without upgrading, the plan that
 * lifts it, and the way to that plan for whoever may take it.
 */

const projects: PlanLimitReached = {
  limit: { key: "projects", value: 3 },
  current: 3,
  upgrade_path: "pro",
}

const REMEDY = "Archive a project you have finished with to free a slot."

/** The session, with every Workspace's role set to `role`. */
function sessionAs(role: MemberRole): SessionEnvelope {
  return {
    ...verifiedSessionFixture,
    workspaces: verifiedSessionFixture.workspaces.map((workspace) => ({
      ...workspace,
      role,
    })),
  }
}

describe("PlanLimitNotice", () => {
  it("names the limit, the count and the plan that lifts it, each on its own line", () => {
    render(<PlanLimitNotice limit={projects} role={null} remedy={REMEDY} />)

    const notice = screen.getByRole("alert")
    expect(
      [...notice.querySelectorAll("p")].map((line) => line.textContent)
    ).toEqual([
      "Project limit reached",
      "3 of 3 active projects",
      REMEDY,
      "Pro lifts this limit.",
    ])
    // Nobody to offer the upgrade to, so nothing is offered.
    expect(within(notice).queryByRole("link")).toBeNull()
  })

  it("sends the owner to Settings → Billing", () => {
    render(<PlanLimitNotice limit={projects} role="owner" remedy={REMEDY} />)

    const notice = screen.getByRole("alert")
    expect(
      within(notice).getByRole("link", { name: "See plans" })
    ).toHaveAttribute("href", "/settings/billing")
    expect(notice).not.toHaveTextContent("Ask the owner")
  })

  it.each(MEMBER_ROLE.filter((role) => role !== "owner"))(
    "tells a %s whom to ask, and offers no way to billing",
    (role) => {
      render(<PlanLimitNotice limit={projects} role={role} />)

      const notice = screen.getByRole("alert")
      expect(notice).toHaveTextContent(
        "Pro lifts this limit. Ask the owner to upgrade this workspace."
      )
      expect(within(notice).queryByRole("link")).toBeNull()
    }
  )

  it("reads the role from the session when it is not handed one", () => {
    const { unmount } = render(
      <SessionProvider session={sessionAs("owner")}>
        <PlanLimitNotice limit={projects} />
      </SessionProvider>
    )
    expect(screen.getByRole("link", { name: "See plans" })).toBeInTheDocument()
    unmount()

    render(
      <SessionProvider session={sessionAs("member")}>
        <PlanLimitNotice limit={projects} />
      </SessionProvider>
    )
    expect(screen.queryByRole("link")).toBeNull()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Ask the owner to upgrade this workspace."
    )
  })

  it("offers no upgrade when no plan lifts the limit", () => {
    render(
      <PlanLimitNotice
        limit={{ ...projects, upgrade_path: null }}
        role="owner"
        remedy={REMEDY}
      />
    )

    const notice = screen.getByRole("alert")
    expect(notice).not.toHaveTextContent("lifts this limit")
    expect(within(notice).queryByRole("link")).toBeNull()
    expect(notice).toHaveTextContent(REMEDY)
  })
})
