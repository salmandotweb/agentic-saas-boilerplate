import type { Project } from "@acme/shared"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api"

/**
 * `/projects/:projectId/settings` by role (architecture 02): a `member` edits
 * the fields and sees no danger zone, so never sends `archived`; an `admin`
 * gets the danger zone, where a delete takes the typed name and a refused
 * one stays in its dialog with the API's sentence. The API is stubbed at
 * `lib/api.ts`.
 */

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}))
const client = vi.hoisted(() => ({ api: vi.fn(), apiData: vi.fn() }))
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api: client.api,
  apiData: client.apiData,
}))

const { ProjectSettings } = await import("./project-settings")

const project: Project = {
  id: "proj_01j9xk3m4np6q7r8s9t0v1w2x3",
  workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
  name: "Checkout",
  slug: "checkout",
  description: null,
  state: "active",
  created_by: null,
  archived_at: null,
  created_at: "2026-09-21T08:00:00.000Z",
  updated_at: "2026-09-21T08:00:00.000Z",
}

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

/** Opens the delete, types the Project's name and confirms. */
async function confirmDelete(): Promise<HTMLElement> {
  fireEvent.click(screen.getByRole("button", { name: "Delete project…" }))
  const dialog = await screen.findByRole("dialog")
  fireEvent.change(within(dialog).getByLabelText(/to confirm/), {
    target: { value: "Checkout" },
  })
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Delete project" })
  )
  return dialog
}

beforeEach(() => {
  for (const fn of Object.values(router)) fn.mockReset()
  client.api.mockReset()
  client.apiData.mockReset()
  toast.success.mockReset()
})

describe("ProjectSettings", () => {
  it("lets a member edit the fields, with no danger zone and no archived sent", async () => {
    client.apiData.mockResolvedValue({ ...project, name: "Checkout v2" })
    render(<ProjectSettings project={project} role="member" />, { wrapper })

    expect(
      screen.queryByRole("region", { name: "Danger zone" })
    ).not.toBeInTheDocument()
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Checkout v2" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }))

    await waitFor(() =>
      expect(client.apiData).toHaveBeenCalledWith(`/projects/${project.id}`, {
        method: "PATCH",
        body: { name: "Checkout v2" },
      })
    )
  })

  it("shows a viewer the fields read-only", () => {
    render(<ProjectSettings project={project} role="viewer" />, { wrapper })

    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("region", { name: "Danger zone" })
    ).not.toBeInTheDocument()
  })

  it("keeps a refused delete in its dialog, with the API's sentence", async () => {
    client.api.mockRejectedValue(
      new ApiError(
        503,
        "upstream_unavailable",
        "The project could not be deleted. Try again.",
        "req_503"
      )
    )
    render(<ProjectSettings project={project} role="admin" />, { wrapper })

    const dialog = await confirmDelete()

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "The project could not be deleted. Try again."
    )
    expect(
      within(dialog).getByRole("button", { name: "Delete project" })
    ).toBeEnabled()
    expect(router.replace).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })

  it("lands on the list with a toast naming the deleted Project", async () => {
    client.api.mockResolvedValue(undefined)
    render(<ProjectSettings project={project} role="admin" />, { wrapper })

    await confirmDelete()

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Checkout deleted")
    )
    expect(router.replace).toHaveBeenCalledWith("/projects")
  })

  it("archives with a toast, and the page refreshes in place", async () => {
    client.apiData.mockResolvedValue({ ...project, state: "archived" })
    render(<ProjectSettings project={project} role="admin" />, { wrapper })

    fireEvent.click(screen.getByRole("button", { name: "Archive project…" }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Archive project" })
    )

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Checkout archived")
    )
    expect(router.refresh).toHaveBeenCalled()
    expect(router.replace).not.toHaveBeenCalled()
  })

  it("tells an admin to restore an archived Project to edit it, and anyone else that it cannot be edited", () => {
    const archived: Project = {
      ...project,
      state: "archived",
      archived_at: "2026-09-22T08:00:00.000Z",
    }
    const { unmount } = render(
      <ProjectSettings project={archived} role="admin" />,
      { wrapper }
    )
    expect(
      screen.getByText("Restore this project to edit these.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
    unmount()

    render(<ProjectSettings project={archived} role="member" />, { wrapper })
    expect(
      screen.getByText("An archived project can't be edited.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument()
  })
})
