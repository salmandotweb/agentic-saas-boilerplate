"use client"

import type { Project } from "@acme/shared"
import { IDEMPOTENCY_KEY_HEADER, MAX_PAGE_SIZE } from "@acme/shared/constants"
import type { CreateProject, UpdateProject } from "@acme/shared/schemas"
import {
  queryOptions,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { toast } from "sonner"

import { api, apiData, apiPage } from "@/lib/api"
import { APP_ROUTES, projectPath } from "@/lib/routes"

export const projectKeys = {
  all: ["projects"] as const,
  detail: (projectId: string) =>
    [...projectKeys.all, "detail", projectId] as const,
  list: (workspaceId: string) =>
    [...projectKeys.all, "list", workspaceId] as const,
}

/**
 * One Project, `GET /projects/:projectId`, for a control outside its pages
 * that needs its current state; the writes below keep it current.
 */
export function projectOptions(projectId: string) {
  return queryOptions({
    queryKey: projectKeys.detail(projectId),
    queryFn: ({ signal }) =>
      apiData<Project>(`/projects/${encodeURIComponent(projectId)}`, {
        signal,
      }),
    staleTime: 10_000,
    refetchInterval: 15_000,
  })
}

/**
 * The active Workspace's live Projects, `GET /workspaces/:workspaceId/projects`
 * — what the command palette lists and the new-project dialog counts
 * against the plan (scope 03, 08). Archived Projects are left out, as the API
 * leaves them out unless asked. One page of the largest size.
 */
export function projectsOptions(workspaceId: string) {
  return queryOptions({
    queryKey: projectKeys.list(workspaceId),
    queryFn: async ({ signal }): Promise<readonly Project[]> =>
      (
        await apiPage<Project>(`/workspaces/${workspaceId}/projects`, {
          signal,
          limit: MAX_PAGE_SIZE,
        })
      ).data,
    staleTime: 60_000,
  })
}

export function useProjects(workspaceId: string | null) {
  return useQuery({
    ...projectsOptions(workspaceId ?? ""),
    enabled: workspaceId !== null,
  })
}

/**
 * `POST /workspaces/:workspaceId/projects` — `member` and above, and
 * `403 plan_limit_reached` past the plan's active Projects. The new Project
 * joins the cached list at once, and the page moves to its overview (scope
 * 03's Project record row). It carries the
 * `Idempotency-Key` its caller keeps for that body, so creating it again
 * after an answer that never came is answered with the first Project rather
 * than a second one (architecture 04 § Idempotency).
 */
export function useCreateProject(workspaceId: string) {
  const router = useRouter()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      body,
      idempotencyKey,
    }: {
      body: CreateProject
      idempotencyKey: string
    }) =>
      apiData<Project>(`/workspaces/${workspaceId}/projects`, {
        method: "POST",
        body,
        headers: { [IDEMPOTENCY_KEY_HEADER]: idempotencyKey },
      }),
    onSuccess: async (project) => {
      await queryClient.invalidateQueries({
        queryKey: projectKeys.list(workspaceId),
      })
      router.push(projectPath(project.id))
    },
  })
}

/**
 * `PATCH /projects/:projectId` for the fields — `member` and above. The
 * cached list and the page both show the stored row afterwards.
 */
export function useUpdateProject(
  project: Pick<Project, "id" | "workspace_id">
) {
  const router = useRouter()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: UpdateProject) =>
      apiData<Project>(`/projects/${project.id}`, { method: "PATCH", body }),
    onSuccess: async (stored) => {
      queryClient.setQueryData(projectKeys.detail(project.id), stored)
      await queryClient.invalidateQueries({
        queryKey: projectKeys.list(project.workspace_id),
      })
      router.refresh()
    },
  })
}

/**
 * Archive (`true`) or restore (`false`): `PATCH /projects/:projectId` with
 * `archived` alone — `admin` and above (`project:manage`), and a restore is
 * `403 plan_limit_reached` past the plan's active Projects. An archived
 * Project leaves the default list; the audit log keeps every row. The page refreshes in place, so a toast names what just happened —
 * with no undo in it: a restore goes through its own confirmation.
 */
export function useSetProjectArchived(
  project: Pick<Project, "id" | "workspace_id" | "name">
) {
  const router = useRouter()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (archived: boolean) =>
      apiData<Project>(`/projects/${project.id}`, {
        method: "PATCH",
        body: { archived } satisfies UpdateProject,
      }),
    onSuccess: async (stored, archived) => {
      queryClient.setQueryData(projectKeys.detail(project.id), stored)
      await queryClient.invalidateQueries({
        queryKey: projectKeys.list(project.workspace_id),
      })
      router.refresh()
      toast.success(
        archived ? `${project.name} archived` : `${project.name} restored`
      )
    },
  })
}

/**
 * `DELETE /projects/:projectId` — `admin` and above. Lands on the Projects
 * list with a toast naming what went, so a list left empty by it still says
 * the delete worked.
 */
export function useDeleteProject(
  project: Pick<Project, "id" | "workspace_id" | "name">
) {
  const router = useRouter()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api<void>(`/projects/${project.id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: projectKeys.list(project.workspace_id),
      })
      router.replace(APP_ROUTES.projects)
      router.refresh()
      toast.success(`${project.name} deleted`)
    },
  })
}
