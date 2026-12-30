import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { sessionFixture } from "@/features/auth/fixtures"
import { ApiError } from "@/lib/api"

import {
  ADA_USER_ID,
  memberFixtures,
  ownerFixture,
  pendingInvitation,
} from "../fixtures"
import { addressesIn, InviteDialog, type InviteResult } from "./invite-dialog"

/**
 * The invite dialog (scope 02 § UI) and, through the Members container, scope
 * 12's row "Plan in the session envelope": after two open invitations a Free
 * Workspace's dialog reads `3 of 3 seats used`, the limit from the
 * envelope's `limits.seats` and the count from the two lists. The API is
 * stubbed at `lib/api.ts`.
 */

const client = vi.hoisted(() => ({
  apiData: vi.fn(),
  apiAll: vi.fn(),
  api: vi.fn(),
}))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}))
// The container's "Leave workspace" navigates once it lands.
vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiData: client.apiData,
  apiAll: client.apiAll,
  api: client.api,
}))

const { Members } = await import("./members")

const free = sessionFixture.workspaces[0]!
const team = sessionFixture.workspaces[1]!

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: {
      // The page's server read is fresh: nothing refetches on mount.
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  })
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

function renderDialog(
  overrides: Partial<Parameters<typeof InviteDialog>[0]> = {}
) {
  const onSend = vi.fn()
  render(
    <InviteDialog
      open
      onOpenChange={vi.fn()}
      seats={{ used: 1, limit: 3 }}
      sending={false}
      results={{}}
      onSend={onSend}
      {...overrides}
    />
  )
  return { onSend }
}

function type(text: string, key = "Enter") {
  const input = screen.getByLabelText("Email addresses")
  fireEvent.change(input, { target: { value: text } })
  fireEvent.keyDown(input, { key })
}

beforeEach(() => {
  client.apiData.mockReset()
  client.apiAll.mockReset()
  client.api.mockReset()
  router.replace.mockReset()
  toast.success.mockReset()
})

describe("arriving from the palette's Invite a member (?invite=1)", () => {
  it("opens the dialog on arrival, and leaves the URL without it once closed", async () => {
    render(
      <Members
        workspace={{ id: team.id, name: team.name, seats: team.limits.seats }}
        meId={ADA_USER_ID}
        canManage
        initialMembers={[ownerFixture]}
        initialInvitations={[]}
        inviteOnArrival
      />,
      { wrapper }
    )

    const dialog = await screen.findByRole("dialog")
    expect(within(dialog).getByLabelText("Email addresses")).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/settings/members")
    )
  })

  it("stays closed for a caller who may not invite", () => {
    render(
      <Members
        workspace={{ id: team.id, name: team.name, seats: team.limits.seats }}
        meId={ADA_USER_ID}
        canManage={false}
        initialMembers={[ownerFixture]}
        initialInvitations={null}
        inviteOnArrival
      />,
      { wrapper }
    )

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
  })
})

describe("the seat counter (scope 06, Plan in the session envelope)", () => {
  it("reads 3 of 3 seats used on Free after two open invitations", async () => {
    render(
      <Members
        workspace={{ id: free.id, name: free.name, seats: free.limits.seats }}
        meId={ADA_USER_ID}
        canManage
        initialMembers={[ownerFixture]}
        initialInvitations={[
          pendingInvitation("lee@example.com", 1),
          pendingInvitation("kim@example.com", 2),
        ]}
      />,
      { wrapper }
    )

    fireEvent.click(screen.getByRole("button", { name: "Invite people" }))
    const dialog = await screen.findByRole("dialog")

    expect(within(dialog).getByText("3 of 3 seats used")).toBeInTheDocument()
    expect(
      within(dialog).getByText(
        "Invitations hold seats too: revoke one or remove a member."
      )
    ).toBeInTheDocument()
  })

  it("is absent where the plan's seats are unlimited", async () => {
    render(
      <Members
        workspace={{ id: team.id, name: team.name, seats: team.limits.seats }}
        meId={ADA_USER_ID}
        canManage
        initialMembers={[ownerFixture]}
        initialInvitations={[]}
      />,
      { wrapper }
    )

    fireEvent.click(screen.getByRole("button", { name: "Invite people" }))
    const dialog = await screen.findByRole("dialog")

    expect(within(dialog).queryByText(/seats? used/)).not.toBeInTheDocument()
  })
})

describe("sending", () => {
  it("sends one invitation per address, in order, and shows each refusal beside its address", async () => {
    const seatRefusal = new ApiError(
      403,
      "plan_limit_reached",
      "The Free plan includes 3 seats (members plus open invitations), and this workspace has 3. Upgrade to Pro for more.",
      "req_1",
      [],
      null,
      { limit: { key: "seats", value: 3 }, current: 3, upgrade_path: "pro" }
    )
    client.apiData
      .mockResolvedValueOnce(pendingInvitation("lee@example.com", 1))
      .mockResolvedValueOnce(pendingInvitation("kim@example.com", 2))
      .mockRejectedValueOnce(seatRefusal)
    client.apiAll.mockResolvedValue({ data: [], complete: true })

    render(
      <Members
        workspace={{ id: free.id, name: free.name, seats: 3 }}
        meId={ADA_USER_ID}
        canManage
        initialMembers={[ownerFixture]}
        initialInvitations={[]}
      />,
      { wrapper }
    )
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }))
    await screen.findByRole("dialog")
    fireEvent.change(screen.getByLabelText("Email addresses"), {
      target: { value: "lee@example.com, kim@example.com jo@example.com" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Send 3 invitations" }))

    await waitFor(() => expect(client.apiData).toHaveBeenCalledTimes(3))
    expect(client.apiData.mock.calls.map(([, init]) => init.body)).toEqual([
      { email: "lee@example.com", role: "member" },
      { email: "kim@example.com", role: "member" },
      { email: "jo@example.com", role: "member" },
    ])
    expect(client.apiData.mock.calls[0]?.[0]).toBe(
      `/workspaces/${free.id}/members`
    )
    // Each address its own Idempotency-Key (architecture 04 § Idempotency).
    const keys = client.apiData.mock.calls.map(
      ([, init]) => init.headers["Idempotency-Key"]
    )
    expect(new Set(keys).size).toBe(3)

    const jo = await screen.findByText("Seat limit reached")
    const row = jo.closest("li")!
    expect(within(row).getByText("jo@example.com")).toBeInTheDocument()
    expect(row).toHaveTextContent("3 of 3 seats")
    expect(row).toHaveTextContent("Pro lifts this limit.")
    expect(
      within(
        screen.getByRole("list", { name: "Addresses to invite" })
      ).getAllByText("Invited")
    ).toHaveLength(2)
    // A refusal keeps the dialog open on its results, to send it again.
    expect(screen.getByRole("dialog")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Send again" })
    ).toBeInTheDocument()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("closes once every address is sent, and says so", async () => {
    client.apiData
      .mockResolvedValueOnce(pendingInvitation("lee@example.com", 1))
      .mockResolvedValueOnce(pendingInvitation("kim@example.com", 2))
    client.apiAll.mockResolvedValue({ data: [], complete: true })

    render(
      <Members
        workspace={{ id: team.id, name: team.name, seats: team.limits.seats }}
        meId={ADA_USER_ID}
        canManage
        initialMembers={memberFixtures.slice()}
        initialInvitations={[]}
      />,
      { wrapper }
    )
    fireEvent.click(screen.getByRole("button", { name: "Invite people" }))
    await screen.findByRole("dialog")
    fireEvent.change(screen.getByLabelText("Email addresses"), {
      target: { value: "lee@example.com kim@example.com" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Send 2 invitations" }))

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
    expect(toast.success).toHaveBeenCalledExactlyOnceWith("2 invitations sent")
  })
})

describe("the rows' writes", () => {
  /** Opens a row's role picker and moves one option up or down, as keys do. */
  async function pickRole(name: string, key: "ArrowUp" | "ArrowDown") {
    const trigger = screen.getByRole("combobox", { name })
    act(() => trigger.focus())
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute("aria-selected", "true")
    )
    const chosen = document.activeElement!
    fireEvent.keyDown(chosen, { key })
    await waitFor(() => expect(document.activeElement).not.toBe(chosen))
    fireEvent.keyDown(document.activeElement!, { key: "Enter" })
  }

  function renderMembers() {
    // Each write refreshes its list: the Members as they were, and no
    // invitation left.
    client.apiAll.mockImplementation((path: string) =>
      Promise.resolve({
        data: path.endsWith("/members") ? memberFixtures.slice() : [],
        complete: true,
      })
    )
    render(
      <Members
        workspace={{ id: free.id, name: "Ada's workspace", seats: 3 }}
        meId={ADA_USER_ID}
        canManage
        initialMembers={memberFixtures.slice()}
        initialInvitations={[pendingInvitation("lee@example.com", 1)]}
      />,
      { wrapper }
    )
  }

  it("says a role change landed", async () => {
    client.apiData.mockResolvedValue({ ...memberFixtures[1]!, role: "viewer" })
    renderMembers()

    // Member to the next one down the list.
    await pickRole("Role for Sam Reyes", "ArrowDown")

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Sam Reyes is now a viewer")
    )
  })

  it("says a removal landed", async () => {
    client.api.mockResolvedValue(undefined)
    renderMembers()

    fireEvent.click(screen.getByRole("button", { name: "Remove Sam Reyes" }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
      target: { value: "Sam Reyes" },
    })
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Remove member" })
    )

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Sam Reyes removed")
    )
  })

  it("says a revoke landed", async () => {
    client.api.mockResolvedValue(undefined)
    renderMembers()

    fireEvent.click(
      screen.getByRole("button", {
        name: "Revoke the invitation to lee@example.com",
      })
    )
    const dialog = await screen.findByRole("dialog")
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Revoke invitation" })
    )

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(
        "Invitation to lee@example.com revoked"
      )
    )
  })

  it("says nothing when a write is refused; the row does", async () => {
    client.apiData.mockRejectedValue(
      new ApiError(409, "conflict", "Sam Reyes left this workspace.")
    )
    renderMembers()

    await pickRole("Role for Sam Reyes", "ArrowDown")

    await waitFor(() => expect(client.apiData).toHaveBeenCalledTimes(1))
    expect(
      await within(screen.getByRole("row", { name: /Sam Reyes/ })).findByRole(
        "alert"
      )
    ).toHaveTextContent("Sam Reyes left this workspace.")
    expect(toast.success).not.toHaveBeenCalled()
  })
})

describe("InviteDialog", () => {
  it("turns typed and pasted addresses into chips", () => {
    renderDialog()

    type("sam@example.com")
    fireEvent.paste(screen.getByLabelText("Email addresses"), {
      clipboardData: { getData: () => "a@example.com; b@example.com" },
    })

    const chips = screen.getByRole("list", { name: "Addresses to invite" })
    expect(within(chips).getByText("sam@example.com")).toBeInTheDocument()
    expect(within(chips).getByText("a@example.com")).toBeInTheDocument()
    expect(within(chips).getByText("b@example.com")).toBeInTheDocument()
  })

  it("sends every address with the one role, member unless changed", () => {
    const { onSend } = renderDialog()

    type("sam@example.com", ",")
    type("lee@example.com")
    fireEvent.click(screen.getByRole("button", { name: "Send 2 invitations" }))

    expect(onSend).toHaveBeenCalledWith(
      ["sam@example.com", "lee@example.com"],
      "member"
    )
    expect(
      screen.getByText("Can create and edit projects.")
    ).toBeInTheDocument()
  })

  it("shows the seat count under the title, before anything is typed", () => {
    renderDialog({ seats: { used: 1, limit: 3 } })

    const dialog = screen.getByRole("dialog")
    const counter = within(dialog).getByText("1 of 3 seats used")
    // Directly after the title and its description, ahead of the fields.
    expect(
      counter.compareDocumentPosition(
        within(dialog).getByLabelText("Email addresses")
      ) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(dialog.querySelector('[data-slot="seat-limit"]')).toBeNull()
  })

  it("closes on a run that sent every address, with a toast", () => {
    const onOpenChange = vi.fn()
    const onSend = vi.fn()
    const props = {
      open: true,
      onOpenChange,
      seats: { used: 1, limit: 3 },
      onSend,
    }
    const { rerender } = render(
      <InviteDialog {...props} sending={false} results={{}} />
    )

    type("sam@example.com")
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }))
    expect(onSend).toHaveBeenCalledWith(["sam@example.com"], "member")

    // The container's run: sending, then settled with every address in.
    rerender(
      <InviteDialog
        {...props}
        sending
        results={{ "sam@example.com": { status: "sending" } }}
      />
    )
    expect(onOpenChange).not.toHaveBeenCalled()
    rerender(
      <InviteDialog
        {...props}
        sending={false}
        results={{ "sam@example.com": { status: "sent" } }}
      />
    )

    expect(onOpenChange).toHaveBeenCalledExactlyOnceWith(false)
    expect(toast.success).toHaveBeenCalledExactlyOnceWith("Invitation sent")
  })

  it("offers Send again while a refused address is left, and only Done once all are in", () => {
    renderDialog({
      results: {
        "sam@example.com": { status: "sent" },
        "lee@example.com": {
          status: "refused",
          message: "The server did not answer.",
          planLimit: null,
        },
      },
    })
    type("sam@example.com")
    type("lee@example.com")

    expect(
      screen.getByRole("button", { name: "Send again" })
    ).toBeInTheDocument()

    fireEvent.click(
      screen.getByRole("button", { name: "Remove lee@example.com" })
    )

    expect(screen.getByRole("button", { name: "Done" })).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /^Send/ })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Cancel" })
    ).not.toBeInTheDocument()
  })

  it("marks an address that is not one and sends nothing until it is fixed", () => {
    const { onSend } = renderDialog()

    type("not-an-address")
    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }))

    expect(onSend).not.toHaveBeenCalled()
    expect(screen.getByText("Not a valid address")).toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Fix or remove the addresses marked as not valid"
    )
  })

  it("says the limit on opening, and how to free a seat once, whether or not an address carries it", () => {
    renderDialog({ seats: { used: 3, limit: 3 } })
    const limit = screen
      .getByRole("dialog")
      .querySelector('[data-slot="seat-limit"]')
    expect(limit).toHaveTextContent("3 of 3 seats used")
    expect(limit).toHaveTextContent(
      "Invitations hold seats too: revoke one or remove a member."
    )
    // Sending stays open: re-inviting a pending address takes no new seat,
    // and the API decides.
    expect(
      screen.getByRole("button", { name: "Send invitation" })
    ).toBeEnabled()
    cleanup()

    renderDialog({
      seats: { used: 3, limit: 3 },
      results: {
        "jo@example.com": {
          status: "refused",
          message: "The Free plan includes 3 seats.",
          planLimit: {
            limit: { key: "seats", value: 3 },
            current: 3,
            upgrade_path: "pro",
          },
        },
      },
    })
    type("jo@example.com")

    expect(screen.getByText("Seat limit reached")).toBeInTheDocument()
    expect(screen.getAllByText(/remove a member/)).toHaveLength(1)
  })

  it("shows the seat limit once, and a short line on every other address past it", () => {
    const refused: InviteResult = {
      status: "refused",
      message: "The Free plan includes 3 seats.",
      planLimit: {
        limit: { key: "seats", value: 3 },
        current: 3,
        upgrade_path: "pro",
      },
    }
    renderDialog({
      seats: { used: 3, limit: 3 },
      results: { "jo@example.com": refused, "ray@example.com": refused },
    })
    type("jo@example.com")
    type("ray@example.com")

    expect(screen.getAllByText("Seat limit reached")).toHaveLength(1)
    const ray = screen.getByText("ray@example.com").closest("li")!
    expect(within(ray).getByRole("alert")).toHaveTextContent("No seat left")
    expect(screen.getByText("jo@example.com").closest("li")).toHaveTextContent(
      "Seat limit reached"
    )
  })

  it("shows a refusal that is not the plan's beside its address", () => {
    const results: Record<string, InviteResult> = {
      "sam@example.com": {
        status: "refused",
        message: "That person is already a member.",
        planLimit: null,
      },
    }
    renderDialog({ results })

    type("sam@example.com")

    expect(screen.getByRole("alert")).toHaveTextContent(
      "That person is already a member."
    )
  })
})

describe("addressesIn", () => {
  it("splits on commas, semicolons and spaces, lower-cased", () => {
    expect(addressesIn(" A@x.com,b@x.com;  c@x.com\nD@x.com ")).toEqual([
      "a@x.com",
      "b@x.com",
      "c@x.com",
      "d@x.com",
    ])
  })
})
