import type { Project } from "@acme/shared"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, renderHook, waitFor } from "@testing-library/react"
import type { ReactNode } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api"

/**
 * Scope 03's Project record row, from the web's side: a Project created from
 * `/projects` joins the Workspace's list — the query the command palette and
 * the new-project dialog's counter read — and opens `/projects/:projectId`;
 * archive sends `archived` alone; archive, restore and delete each end in a
 * toast naming the Project; a refused delete goes nowhere. The API is stubbed
 * at `lib/api.ts`, the router at `next/navigation` and the toast at `sonner`.
 */

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}))
const client = vi.hoisted(() => ({
  api: vi.fn(),
  apiData: vi.fn(),
  apiPage: vi.fn(),
}))

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock("next/navigation", () => ({ useRouter: () => router }))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api: client.api,
  apiData: client.apiData,
  apiPage: client.apiPage,
}))

const {
  projectKeys,
  useCreateProject,
  useDeleteProject,
  useProjects,
  useSetProjectArchived,
} = await import("./use-projects")

const WORKSPACE = "ws_01j9xk3m4np6q7r8s9t0v1w2x3"

const created: Project = {
  id: "proj_01j9xk3m4np6q7r8s9t0v1w2x9",
  workspace_id: WORKSPACE,
  name: "Billing",
  slug: "billing",
  description: null,
  state: "active",
  created_by: "usr_01j9xk3m4np6q7r8s9t0v1w2x3",
  archived_at: null,
  created_at: "2026-09-23T08:00:00.000Z",
  updated_at: "2026-09-23T08:00:00.000Z",
}

let queryClient: QueryClient

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  )
}

beforeEach(() => {
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  for (const fn of Object.values(router)) fn.mockReset()
  for (const fn of Object.values(client)) fn.mockReset()
  for (const fn of Object.values(toast)) fn.mockReset()
})

describe("useCreateProject", () => {
  it("puts the new Project in the Workspace's list and opens its overview", async () => {
    client.apiPage.mockResolvedValue({
      data: [],
      next_cursor: null,
      has_more: false,
    })
    const listed = renderHook(() => useProjects(WORKSPACE), { wrapper })
    await waitFor(() => expect(listed.result.current.data).toEqual([]))

    client.apiData.mockResolvedValue(created)
    client.apiPage.mockResolvedValue({
      data: [created],
      next_cursor: null,
      has_more: false,
    })
    const { result } = renderHook(() => useCreateProject(WORKSPACE), {
      wrapper,
    })
    act(() =>
      result.current.mutate({
        body: { name: "Billing" },
        idempotencyKey: "0f".repeat(16),
      })
    )

    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(`/projects/${created.id}`)
    )
    expect(client.apiData).toHaveBeenCalledWith(
      `/workspaces/${WORKSPACE}/projects`,
      {
        method: "POST",
        body: { name: "Billing" },
        headers: { "Idempotency-Key": "0f".repeat(16) },
      }
    )
    await waitFor(() => expect(listed.result.current.data).toEqual([created]))
  })

  it("stays put when the plan refuses a fourth active Project", async () => {
    client.apiData.mockRejectedValue(
      new ApiError(403, "plan_limit_reached", "Limit.")
    )
    const { result } = renderHook(() => useCreateProject(WORKSPACE), {
      wrapper,
    })

    act(() =>
      result.current.mutate({
        body: { name: "Fourth" },
        idempotencyKey: "0e".repeat(16),
      })
    )

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(router.push).not.toHaveBeenCalled()
  })
})

describe("useSetProjectArchived", () => {
  it("sends archived alone, and refreshes the page and the list", async () => {
    client.apiData.mockResolvedValue({ ...created, state: "archived" })
    const invalidate = vi.spyOn(queryClient, "invalidateQueries")
    const { result } = renderHook(() => useSetProjectArchived(created), {
      wrapper,
    })

    act(() => result.current.mutate(true))

    await waitFor(() => expect(router.refresh).toHaveBeenCalled())
    expect(client.apiData).toHaveBeenCalledWith(`/projects/${created.id}`, {
      method: "PATCH",
      body: { archived: true },
    })
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: projectKeys.list(WORKSPACE),
    })
    expect(toast.success).toHaveBeenCalledWith("Billing archived")
    expect(queryClient.getQueryData(projectKeys.detail(created.id))).toEqual({
      ...created,
      state: "archived",
    })
  })

  it("says the Project is back once restored", async () => {
    client.apiData.mockResolvedValue(created)
    const { result } = renderHook(() => useSetProjectArchived(created), {
      wrapper,
    })

    act(() => result.current.mutate(false))

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Billing restored")
    )
    expect(client.apiData).toHaveBeenCalledWith(`/projects/${created.id}`, {
      method: "PATCH",
      body: { archived: false },
    })
    expect(queryClient.getQueryData(projectKeys.detail(created.id))).toEqual(
      created
    )
  })

  it("says nothing happened when the restore is refused", async () => {
    client.apiData.mockRejectedValue(
      new ApiError(403, "plan_limit_reached", "Limit.")
    )
    const { result } = renderHook(() => useSetProjectArchived(created), {
      wrapper,
    })

    act(() => result.current.mutate(false))

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(toast.success).not.toHaveBeenCalled()
    expect(router.refresh).not.toHaveBeenCalled()
  })
})

describe("useDeleteProject", () => {
  it("lands on the Projects list once deleted", async () => {
    client.api.mockResolvedValue(undefined)
    const { result } = renderHook(() => useDeleteProject(created), {
      wrapper,
    })

    act(() => result.current.mutate())

    await waitFor(() =>
      expect(router.replace).toHaveBeenCalledWith("/projects")
    )
    expect(client.api).toHaveBeenCalledWith(`/projects/${created.id}`, {
      method: "DELETE",
    })
    expect(toast.success).toHaveBeenCalledWith("Billing deleted")
  })

  it("goes nowhere when the delete is refused", async () => {
    client.api.mockRejectedValue(
      new ApiError(
        403,
        "forbidden",
        "Only an admin or the owner can delete a project."
      )
    )
    const { result } = renderHook(() => useDeleteProject(created), {
      wrapper,
    })

    act(() => result.current.mutate())

    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(router.replace).not.toHaveBeenCalled()
    expect(toast.success).not.toHaveBeenCalled()
  })
})
