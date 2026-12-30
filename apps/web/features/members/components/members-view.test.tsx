import type { Member } from "@acme/shared/schemas"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import {
  ADA_USER_ID,
  invitationFixtures,
  memberFixtures,
  ownerFixture,
} from "../fixtures"
import {
  LEAVE_CONSEQUENCE,
  type MembersActions,
  MembersView,
  revokeConsequence,
} from "./members-view"

/**
 * Settings → Members (scope 02): the table, the role floors it offers, the
 * typed-name removal, and the open invitations.
 */

function actions(overrides: Partial<MembersActions> = {}): MembersActions {
  return {
    busyId: null,
    errors: {},
    planLimits: {},
    resent: new Set(),
    onInvite: vi.fn(),
    onChangeRole: vi.fn(),
    onRemove: vi.fn(() => Promise.resolve()),
    removing: false,
    removeFailure: null,
    onRemoveClosed: vi.fn(),
    onResend: vi.fn(),
    onRevoke: vi.fn(() => Promise.resolve()),
    revoking: false,
    revokeFailure: null,
    onRevokeClosed: vi.fn(),
    onLeave: vi.fn(() => Promise.resolve()),
    leaving: false,
    leaveFailure: null,
    onLeaveClosed: vi.fn(),
    ...overrides,
  }
}

function renderView(
  overrides: Partial<Parameters<typeof MembersView>[0]> = {}
) {
  const props = {
    workspaceName: "Ada's workspace",
    meId: ADA_USER_ID,
    canManage: true,
    members: memberFixtures,
    invitations: invitationFixtures,
    seatLimit: 3,
    actions: actions(),
    ...overrides,
  }
  render(<MembersView {...props} />)
  return props
}

function rowOf(name: string) {
  return screen.getByRole("row", { name: new RegExp(name) })
}

describe("MembersView", () => {
  it("lists each Member with their email, role and when they joined", () => {
    renderView()

    const sam = rowOf("Sam Reyes")
    expect(within(sam).getByText("sam@example.com")).toBeInTheDocument()
    expect(within(sam).getByText("22 Sept")).toBeInTheDocument()
    expect(within(rowOf("Ada Okafor")).getByText("You")).toBeInTheDocument()
  })

  it("offers the owner's row nothing, and says how it changes", () => {
    renderView({ meId: "usr_01j9xk3m4np6q7r8s9t0v1w2x9" })

    const ada = rowOf("Ada Okafor")
    expect(within(ada).getByText("Owner")).toBeInTheDocument()
    expect(
      within(ada).getByText("Changes only by transfer")
    ).toBeInTheDocument()
    expect(within(ada).queryByRole("combobox")).not.toBeInTheDocument()
    expect(
      within(ada).queryByRole("button", { name: /Remove/ })
    ).not.toBeInTheDocument()
  })

  it("lets an admin change another Member's role, inline", () => {
    renderView()

    expect(
      within(rowOf("Sam Reyes")).getByRole("combobox", {
        name: "Role for Sam Reyes",
      })
    ).toBeInTheDocument()
  })

  it("removes a Member only after their name is typed, stating the consequence", async () => {
    const view = renderView()

    fireEvent.click(screen.getByRole("button", { name: "Remove Sam Reyes" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent(
      "Sam Reyes loses access right away. Their name stays in the workspace's history."
    )
    const confirm = within(dialog).getByRole("button", {
      name: "Remove member",
    })
    expect(confirm).toBeDisabled()

    fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
      target: { value: "Sam Reyes" },
    })
    fireEvent.click(confirm)

    await waitFor(() =>
      expect(view.actions.onRemove).toHaveBeenCalledWith(memberFixtures[1])
    )
  })

  it("shows a refusal on the row it belongs to", () => {
    renderView({
      actions: actions({
        errors: {
          [memberFixtures[1]!.user_id]:
            "The owner's role changes only through an ownership transfer.",
        },
      }),
    })

    expect(within(rowOf("Sam Reyes")).getByRole("alert")).toHaveTextContent(
      "ownership transfer"
    )
  })

  it("offers Leave on the caller's own row, behind the workspace's name and its consequence", async () => {
    const sam = memberFixtures[1]!
    const view = renderView({
      canManage: false,
      invitations: null,
      meId: sam.user_id,
    })

    const own = rowOf("Sam Reyes")
    expect(within(own).queryByRole("combobox")).not.toBeInTheDocument()
    fireEvent.click(
      within(own).getByRole("button", { name: "Leave Ada's workspace" })
    )
    // Never one click: the trigger opens the confirmation and nothing else.
    expect(view.actions.onLeave).not.toHaveBeenCalled()
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent(LEAVE_CONSEQUENCE)
    const confirm = within(dialog).getByRole("button", {
      name: "Leave workspace",
    })
    expect(confirm).toBeDisabled()

    fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
      target: { value: "Ada's workspace" },
    })
    fireEvent.click(confirm)

    await waitFor(() => expect(view.actions.onLeave).toHaveBeenCalledTimes(1))
  })

  it("says what leaving costs, and what brings them back", () => {
    expect(LEAVE_CONSEQUENCE).toBe(
      "You lose access right away and need a new invitation to return."
    )
  })

  it("gives an admin Leave on their own row, and no role change or removal of themself", () => {
    const sam = memberFixtures[1]!
    renderView({ meId: sam.user_id })

    const own = rowOf("Sam Reyes")
    expect(within(own).queryByRole("combobox")).not.toBeInTheDocument()
    expect(
      within(own).queryByRole("button", { name: /Remove/ })
    ).not.toBeInTheDocument()
    expect(
      within(own).getByRole("button", { name: "Leave Ada's workspace" })
    ).toBeEnabled()
  })

  it("tells the owner why they cannot leave, and where the transfer is", () => {
    renderView()

    const own = rowOf("Ada Okafor")
    expect(
      within(own).queryByRole("button", { name: /Leave/ })
    ).not.toBeInTheDocument()
    expect(
      within(own).getByText("To leave, transfer ownership first")
    ).toBeInTheDocument()
    expect(
      within(own).getByRole("link", { name: "Workspace settings" })
    ).toHaveAttribute("href", "/settings")
  })

  it("keeps a refused leave's reason in its confirmation", async () => {
    const sam = memberFixtures[1]!
    renderView({
      meId: sam.user_id,
      actions: actions({
        leaveFailure:
          "You own this workspace. Transfer it to another member before you leave.",
      }),
    })

    fireEvent.click(
      screen.getByRole("button", { name: "Leave Ada's workspace" })
    )
    const dialog = await screen.findByRole("dialog")

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Transfer it to another member before you leave."
    )
  })

  it("leaves out the invitations and every action below admin", () => {
    renderView({ canManage: false, invitations: null, meId: "usr_other" })

    expect(
      screen.queryByRole("region", { name: "Invitations" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Invite people" })
    ).not.toBeInTheDocument()
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /Remove/ })
    ).not.toBeInTheDocument()
    expect(screen.queryByText(/seats used/)).not.toBeInTheDocument()
    // The invite is not simply gone: the page says who can.
    expect(
      screen.getByText("Ask an admin or the owner to invite people.")
    ).toBeInTheDocument()
  })

  it("lists the pending and the expired invitations, with resend and revoke", () => {
    const view = renderView()

    const invitations = screen.getByRole("region", { name: "Invitations" })
    expect(within(invitations).getByText("lee@example.com")).toBeInTheDocument()
    expect(within(invitations).getByText("kim@example.com")).toBeInTheDocument()
    expect(
      within(invitations).queryByText("old@example.com")
    ).not.toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("button", {
        name: "Resend the invitation to kim@example.com",
      })
    )
    expect(view.actions.onResend).toHaveBeenCalledWith(invitationFixtures[1])
    expect(
      screen.getByRole("button", {
        name: "Revoke the invitation to lee@example.com",
      })
    ).toBeEnabled()
  })

  it("revokes an invitation only after a confirmation that states the consequence", async () => {
    const view = renderView()

    fireEvent.click(
      screen.getByRole("button", {
        name: "Revoke the invitation to lee@example.com",
      })
    )
    // Never one click: the trigger opens the confirmation and nothing else.
    expect(view.actions.onRevoke).not.toHaveBeenCalled()
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent("Revoke this invitation?")
    expect(dialog).toHaveTextContent(revokeConsequence(invitationFixtures[0]!))
    expect(dialog).toHaveTextContent(
      "The link to lee@example.com stops working and its seat is freed."
    )
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Revoke invitation" })
    )

    await waitFor(() =>
      expect(view.actions.onRevoke).toHaveBeenCalledWith(invitationFixtures[0])
    )
  })

  it("says an expired invitation's revoke frees no seat, since it holds none", () => {
    expect(revokeConsequence(invitationFixtures[1]!)).toBe(
      "It can no longer be resent, but you can invite kim@example.com again."
    )
  })

  it("keeps a refused revoke's reason in its confirmation", async () => {
    renderView({
      actions: actions({
        revokeFailure: "That invitation was already accepted.",
      }),
    })

    fireEvent.click(
      screen.getByRole("button", {
        name: "Revoke the invitation to lee@example.com",
      })
    )
    const dialog = await screen.findByRole("dialog")

    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "That invitation was already accepted."
    )
  })

  it("shows a resend refused for seats as the limit, beside its invitation", () => {
    const expired = invitationFixtures[1]!
    renderView({
      actions: actions({
        errors: {
          [expired.id]:
            "The Free plan includes 3 seats, and this workspace has 3. Upgrade to Pro for more.",
        },
        planLimits: {
          [expired.id]: {
            limit: { key: "seats", value: 3 },
            current: 3,
            upgrade_path: "pro",
          },
        },
      }),
    })

    const row = screen.getByRole("row", { name: /kim@example\.com/ })
    const [notice, ...others] = within(row).getAllByRole("alert")
    expect(others).toHaveLength(0)
    expect(notice).toHaveAttribute("data-slot", "plan-limit-notice")
    expect(notice).toHaveTextContent("Seat limit reached")
    expect(notice).toHaveTextContent("3 of 3 seats")
    expect(notice).toHaveTextContent("Pro lifts this limit.")
    expect(notice).toHaveTextContent(
      "Revoke an invitation or remove a member to free a seat."
    )
  })

  it("counts the seats from the two lists against the envelope's limit, beside the invite", () => {
    renderView()

    const counter = screen.getByText("3 of 3 seats used")
    const toolbar = counter.closest('[data-slot="members-toolbar"]')
    expect(toolbar).not.toBeNull()
    expect(
      within(toolbar as HTMLElement).getByRole("button", {
        name: "Invite people",
      })
    ).toBeInTheDocument()
    // The section's own line stays one short sentence.
    expect(
      screen.getByText("People in this workspace and their roles.")
    ).toBeInTheDocument()
  })

  it("says a resend is running on its row", () => {
    const [pending] = invitationFixtures
    renderView({ actions: actions({ busyId: pending!.id }) })

    const resend = screen.getByRole("button", {
      name: "Resend the invitation to lee@example.com",
    })
    expect(resend).toHaveTextContent("Resending…")
    expect(resend).toBeDisabled()
    expect(
      screen.getByRole("button", {
        name: "Resend the invitation to kim@example.com",
      })
    ).toHaveTextContent("Resend")
  })

  it("says a resend landed on its row, in a status mounted before it, as the verify notice does", () => {
    const [pending] = invitationFixtures
    const props = {
      workspaceName: "Ada's workspace",
      meId: ADA_USER_ID,
      canManage: true,
      members: memberFixtures,
      invitations: invitationFixtures,
      seatLimit: 3,
    }
    const { rerender } = render(<MembersView {...props} actions={actions()} />)
    // Watched from the start, so the sentence is announced when it arrives.
    const status = within(rowOf("lee@example.com")).getByRole("status")
    expect(status).toBeEmptyDOMElement()

    rerender(
      <MembersView
        {...props}
        actions={actions({ resent: new Set([pending!.id]) })}
      />
    )

    expect(within(rowOf("lee@example.com")).getByRole("status")).toBe(status)
    expect(status).toHaveTextContent("New link sent.")
  })

  it("moves focus to the next row once a removed Member's row has gone", async () => {
    const props = {
      workspaceName: "Ada's workspace",
      meId: ADA_USER_ID,
      canManage: true,
      invitations: invitationFixtures,
      seatLimit: 3,
    }
    const lee: Member = {
      ...memberFixtures[1]!,
      user_id: "usr_01j9xk3m4np6q7r8s9t0v1w2x7",
      email: "lee@example.com",
      name: "Lee Park",
    }
    const members = [...memberFixtures, lee]
    const view = actions()
    const { rerender } = render(
      <MembersView {...props} members={members} actions={view} />
    )
    const [, removed, ...rest] = members
    fireEvent.click(
      screen.getByRole("button", { name: `Remove ${removed!.name}` })
    )
    const dialog = await screen.findByRole("dialog")
    fireEvent.change(within(dialog).getByLabelText(/Type .* to confirm/), {
      target: { value: removed!.name },
    })
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove member" })
    )
    await waitFor(() => expect(view.onRemove).toHaveBeenCalledOnce())

    // The list is read again without the Member.
    rerender(
      <MembersView
        {...props}
        members={members.filter((member) => member !== removed)}
        actions={view}
      />
    )

    const next = rest[0]!
    await waitFor(() =>
      expect(
        within(rowOf(next.name)).getByRole("button", {
          name: `Remove ${next.name}`,
        })
      ).toHaveFocus()
    )
  })

  it("moves focus to the invite once the last open invitation is revoked", async () => {
    const props = {
      workspaceName: "Ada's workspace",
      meId: ADA_USER_ID,
      canManage: true,
      members: memberFixtures,
      seatLimit: 3,
    }
    const [pending] = invitationFixtures
    const view = actions()
    const { rerender } = render(
      <MembersView {...props} invitations={[pending!]} actions={view} />
    )
    fireEvent.click(
      screen.getByRole("button", {
        name: `Revoke the invitation to ${pending!.email}`,
      })
    )
    const dialog = await screen.findByRole("dialog")
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Revoke invitation" })
    )
    await waitFor(() => expect(view.onRevoke).toHaveBeenCalledOnce())

    rerender(<MembersView {...props} invitations={[]} actions={view} />)

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Invite people" })
      ).toHaveFocus()
    )
  })

  it("steps the Joined and Sent columns aside on a narrow screen", () => {
    renderView()

    expect(screen.getByRole("columnheader", { name: "Joined" })).toHaveClass(
      "hidden",
      "sm:table-cell"
    )
    expect(screen.getByRole("columnheader", { name: "Sent" })).toHaveClass(
      "hidden",
      "md:table-cell"
    )
    // Each invitation names its role under its address instead.
    expect(
      within(rowOf("kim@example.com")).getByText("Viewer")
    ).toBeInTheDocument()
    // Who, and the actions, wrap rather than push the row off a phone:
    // through the table's own option, not a class of this screen's.
    const cells = within(rowOf("Sam Reyes")).getAllByRole("cell")
    expect(cells[0]).toHaveAttribute("data-wrap", "true")
    expect(cells[1]).toHaveAttribute("data-wrap", "true")
  })

  it("tells a solo owner they are alone here, and offers the invite", () => {
    const solo: Member[] = [ownerFixture]
    const view = renderView({ members: solo, invitations: [] })

    const empty = screen
      .getByText("It's just you so far")
      .closest<HTMLElement>('[data-slot="empty-state"]')!
    expect(
      screen.getByText("Invite teammates to work on projects together.")
    ).toBeInTheDocument()
    // One invite on the screen, the empty state's, in the page's one word
    // for it: the toolbar's steps aside, and the seat counter stays.
    const invites = screen.getAllByRole("button", { name: "Invite people" })
    expect(invites).toEqual([
      within(empty).getByRole("button", { name: "Invite people" }),
    ])
    fireEvent.click(invites[0]!)
    expect(view.actions.onInvite).toHaveBeenCalled()
    expect(screen.getByText("1 of 3 seats used")).toBeInTheDocument()
    // No empty invitations list beside it.
    expect(
      screen.queryByRole("region", { name: "Invitations" })
    ).not.toBeInTheDocument()
  })

  it("lists a solo owner's invitation once one is out, and stops asking for one", () => {
    const [pending] = invitationFixtures
    renderView({ members: [ownerFixture], invitations: [pending!] })

    expect(rowOf(pending!.email)).toBeInTheDocument()
    expect(screen.queryByText("It's just you so far")).toBeNull()
    // The toolbar's invite is back, and it is the only one.
    expect(
      screen.getAllByRole("button", { name: "Invite people" })
    ).toHaveLength(1)
  })

  it("leaves out an empty invitations list, so the toolbar's invite is offered once", () => {
    const view = renderView({ invitations: [] })

    expect(
      screen.queryByRole("region", { name: "Invitations" })
    ).not.toBeInTheDocument()
    const [invite, ...others] = screen.getAllByRole("button", {
      name: "Invite people",
    })
    expect(others).toHaveLength(0)
    fireEvent.click(invite!)
    expect(view.actions.onInvite).toHaveBeenCalledOnce()
  })
})
