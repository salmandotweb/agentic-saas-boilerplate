import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api"

/**
 * `+ New project`'s write carries an `Idempotency-Key` (scope 10 § API,
 * architecture 04 § Idempotency): minted when a body is first submitted,
 * repeated when the same body is sent again after an answer that never came,
 * and new for a changed body or a dialog opened afresh. The API is stubbed at
 * `lib/api.ts`.
 */

const apiData = vi.hoisted(() => vi.fn())
const apiPage = vi.hoisted(() => vi.fn())

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiData,
  apiPage,
}))

const { CreateProjectDialog } = await import("./new-project")

const WORKSPACE = "ws_01j9xk3m4np6q7r8s9t0v1w2x3"
const KEY = /^[0-9a-f]{32}$/

function keysSent(): string[] {
  return apiData.mock.calls.map(
    ([, init]) =>
      (init as { headers: Record<string, string> }).headers["Idempotency-Key"]!
  )
}

function renderDialog(
  context: Pick<
    Parameters<typeof CreateProjectDialog>[0],
    "projectLimit" | "role"
  > = {}
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const onOpenChange = vi.fn()
  const view = (open: boolean) => (
    <QueryClientProvider client={queryClient}>
      <CreateProjectDialog
        workspaceId={WORKSPACE}
        open={open}
        onOpenChange={onOpenChange}
        {...context}
      />
    </QueryClientProvider>
  )
  render(view(true))
  return { onOpenChange }
}

async function submit(name: string) {
  const calls = apiData.mock.calls.length
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: name } })
  fireEvent.click(screen.getByRole("button", { name: "Create project" }))
  await waitFor(() => expect(apiData.mock.calls.length).toBe(calls + 1))
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Create project" })
    ).not.toBeDisabled()
  )
}

beforeEach(() => {
  apiPage.mockReset()
  apiData.mockReset()
  // Every create fails as a dropped connection would: the dialog stays open.
  apiData.mockRejectedValue(
    new ApiError(503, "upstream_unavailable", "Down.", "req_503")
  )
})

describe("CreateProjectDialog", () => {
  it("sends the same key when the same project is created again", async () => {
    renderDialog()

    await submit("Checkout v2")
    await submit("Checkout v2")

    const [first, retry] = keysSent()
    expect(first).toMatch(KEY)
    expect(retry).toBe(first)
  })

  it("sends a new key for a changed body", async () => {
    renderDialog()

    await submit("Checkout v2")
    await submit("Checkout revamp")

    const [first, changed] = keysSent()
    expect(changed).toMatch(KEY)
    expect(changed).not.toBe(first)
  })

  it("starts with a new key once the dialog is closed and opened again", async () => {
    const { onOpenChange } = renderDialog()
    await submit("Checkout v2")

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onOpenChange).toHaveBeenCalledWith(false)
    await submit("Checkout v2")

    const [first, reopened] = keysSent()
    expect(reopened).toMatch(KEY)
    expect(reopened).not.toBe(first)
  })
})

describe("CreateProjectDialog's count", () => {
  const listed = (count: number) => ({
    data: Array.from({ length: count }, (_, index) => ({
      id: `proj_01j9xk3m4np6q7r8s9t0v1w2x${index}`,
    })),
    next_cursor: null,
    has_more: false,
  })

  it("counts the Workspace's active Projects against the envelope's limit", async () => {
    apiPage.mockResolvedValue(listed(2))
    renderDialog({ projectLimit: 3, role: "admin" })

    expect(await screen.findByText(/active projects/)).toHaveTextContent(
      "2 of 3 active projects"
    )
    expect(apiPage).toHaveBeenCalledWith(
      `/workspaces/${WORKSPACE}/projects`,
      expect.objectContaining({ limit: expect.any(Number) })
    )
  })

  it("names who can free a slot to a member at the limit", async () => {
    apiPage.mockResolvedValue(listed(3))
    renderDialog({ projectLimit: 3, role: "member" })

    expect(
      await screen.findByText(
        "Ask an admin or the owner to archive a project you have finished with."
      )
    ).toBeInTheDocument()
  })

  it("reads nothing and counts nothing where the plan has no limit", () => {
    renderDialog({ projectLimit: null, role: "owner" })

    expect(screen.queryByText(/active projects/)).not.toBeInTheDocument()
    expect(apiPage).not.toHaveBeenCalled()
  })
})
