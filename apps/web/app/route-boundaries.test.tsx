import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"

import { fireEvent, render, screen } from "@testing-library/react"
import type { ComponentType } from "react"
import { describe, expect, it, vi } from "vitest"

/**
 * Scope 08 § Loading and error, for every route at once: a route that
 * fetches ships a skeleton (`loading.tsx`) and its own boundary
 * (`error.tsx`) beside it (architecture 05 § Invariants), every skeleton is
 * one — busy, at the page's shape, never a spinner (scope 10) — every
 * boundary quotes a reference and retries, and a page that fetches nothing
 * on the server says where its own states are. Next 16.3 hands a boundary `retry`, not the
 * `unstable_retry` of 16.2, so a boundary reading the old name would render
 * a "Try again" whose handler is `undefined`: pressed, it does nothing.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))

const APP = dirname(fileURLToPath(import.meta.url))

/** Every file under `app/` with this name, as absolute paths. */
function filesNamed(name: string, dir = APP): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return filesNamed(name, path)
    return entry.name === name ? [path] : []
  })
}

/**
 * A page fetches when it reads the session or the API, itself or through a
 * feature's `read` module. A static page and one whose client component
 * does its own writing do not.
 */
const FETCHES =
  /from "@\/lib\/(session|api)"|from "@\/features\/[\w-]+\/read[\w-]*"/

const fetchingPages = filesNamed("page.tsx").filter((page) =>
  FETCHES.test(readFileSync(page, "utf8"))
)

describe("every route that fetches", () => {
  it("finds the routes that read the session or the API", () => {
    const routes = fetchingPages.map((page) =>
      relative(APP, dirname(page)).replaceAll("\\", "/")
    )
    expect(routes).toEqual(
      expect.arrayContaining([
        "(app)/dashboard",
        "(app)/projects",
        "(app)/projects/[projectId]",
        "(app)/projects/[projectId]/settings",
        "(app)/ai",
        "(app)/chat",
        "(app)/chat/[conversationId]",
        "(app)/settings",
        "(app)/settings/members",
        "(app)/settings/billing",
        "(app)/settings/audit-log",
        "(app)/settings/service-tokens",
        "(app)/account",
        "(app)/account/security",
        "(auth)/sign-in",
        "(auth)/sign-up",
        "(auth)/invite/[token]",
      ])
    )
  })

  it.each(fetchingPages.map((page) => [relative(APP, dirname(page)), page]))(
    "%s has a loading.tsx and an error.tsx beside its page",
    (_route, page) => {
      expect(existsSync(join(dirname(page), "loading.tsx"))).toBe(true)
      expect(existsSync(join(dirname(page), "error.tsx"))).toBe(true)
    }
  )
})

/**
 * The shipped pages that read nothing on the server, and where each one's
 * states are: a client-state page's pending and failure live in its forms
 * (scope 08's Verify and reset row), a static page has none to wait for.
 */
const OWN_STATES: Readonly<Record<string, readonly string[]>> = {
  "(auth)/reset": [
    "features/auth/components/request-reset-form.test.tsx",
    "features/auth/components/new-password-form.test.tsx",
  ],
  "(marketing)": [],
  "(marketing)/docs/[[...slug]]": [
    "features/docs/docs-page.test.tsx",
    "features/docs/api-reference.test.tsx",
  ],
  "(marketing)/pricing": [],
  "(marketing)/privacy": [
    "features/legal/legal-pages.draft.test.tsx",
    "features/legal/legal-pages.published.test.tsx",
  ],
  "(marketing)/terms": [
    "features/legal/legal-pages.draft.test.tsx",
    "features/legal/legal-pages.published.test.tsx",
  ],
  "design-system": [],
}

describe("every page that fetches nothing on the server", () => {
  const WEB = join(APP, "..")
  const quiet = filesNamed("page.tsx")
    .filter((page) => !FETCHES.test(readFileSync(page, "utf8")))
    .map((page) => relative(APP, dirname(page)).replaceAll("\\", "/"))

  it("is named, with where its states are proven", () => {
    expect(quiet.sort()).toEqual(Object.keys(OWN_STATES).sort())
    for (const specs of Object.values(OWN_STATES)) {
      for (const spec of specs)
        expect(existsSync(join(WEB, spec)), spec).toBe(true)
    }
  })
})

describe("every loading state", () => {
  const skeletons = filesNamed("loading.tsx").map((file) => [
    relative(APP, file).replaceAll("\\", "/"),
    file,
  ])

  it("exists for the root, the shell and every route that fetches", () => {
    expect(skeletons.length).toBeGreaterThanOrEqual(fetchingPages.length)
    expect(skeletons.map(([name]) => name)).toEqual(
      expect.arrayContaining(["loading.tsx", "(app)/loading.tsx"])
    )
  })

  it.each(skeletons)(
    "%s is a busy skeleton, never a spinner",
    async (_name, file) => {
      const { default: Loading } = (await import(file!)) as {
        default: ComponentType
      }
      const { container } = render(<Loading />)

      expect(
        container.querySelectorAll('[data-slot="skeleton"]').length
      ).toBeGreaterThan(0)
      expect(container.querySelector('[aria-busy="true"]')).not.toBeNull()
      expect(
        container.querySelector(
          '.animate-spin, [role="progressbar"], svg[class*="lucide-loader"]'
        )
      ).toBeNull()
    }
  )
})

type Boundary = ComponentType<{
  error: Error & { digest?: string }
  retry: () => void
}>

describe("every error boundary", () => {
  const boundaries = filesNamed("error.tsx").map((file) => [
    relative(APP, file),
    file,
  ])

  it("exists for the app shell and the root", () => {
    const names = boundaries.map(([name]) => name!.replaceAll("\\", "/"))
    expect(names).toEqual(
      expect.arrayContaining(["error.tsx", "(app)/error.tsx"])
    )
  })

  it.each(boundaries)(
    "%s quotes the reference and retries",
    { timeout: 20_000 },
    async (_name, file) => {
      const source = readFileSync(file!, "utf8")
      expect(source.startsWith('"use client"')).toBe(true)
      expect(source).not.toMatch(/unstable_retry/)

      const { default: ErrorBoundary } = (await import(file!)) as {
        default: Boundary
      }
      const retry = vi.fn()
      render(
        <ErrorBoundary
          error={Object.assign(new Error("fetch failed"), {
            digest: "3052491187",
          })}
          retry={retry}
        />
      )

      expect(screen.getByRole("alert")).toBeInTheDocument()
      expect(screen.getByText("Reference 3052491187")).toBeInTheDocument()
      fireEvent.click(screen.getByRole("button", { name: "Try again" }))
      expect(retry).toHaveBeenCalledOnce()
    }
  )
})
