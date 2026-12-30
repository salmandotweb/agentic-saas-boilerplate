import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { API_BASE_PATH, API_PREFIX } from "@acme/shared/constants/app"
import { RESERVED_SLUGS } from "@acme/shared/constants/slugs"
import { describe, expect, it } from "vitest"

import {
  ACCOUNT_DELETED_ROUTE,
  ACCOUNT_ROUTES,
  APP_ROUTES,
  ARCHIVED_PROJECTS_ROUTE,
  auditLogPath,
  AUTH_ROUTES,
  conversationPath,
  DESIGN_SYSTEM_ROUTE,
  docsPath,
  HOME_ROUTE,
  HOST_SEGMENTS,
  INVITE_MEMBERS_ROUTE,
  invitePath,
  isAppPath,
  isAuthPath,
  isMarketingPath,
  LEGAL_ROUTES,
  MARKETING_ROUTES,
  NEW_PROJECT_ROUTE,
  nextOrHome,
  projectPath,
  projectSettingsPath,
  ROUTE_TABLE,
  safeNextPath,
  SETTINGS_ROUTES,
  SIGNED_OUT_EVERYWHERE_ROUTE,
  signInUrl,
  signUpUrl,
  VERIFY_EXPIRED_ROUTE,
} from "./routes"

describe("isAppPath", () => {
  it("matches a surface and everything nested under it", () => {
    expect(isAppPath("/projects")).toBe(true)
    expect(isAppPath("/projects/proj_01j9xk3m4np6q7r8s9t0v1w2x3")).toBe(true)
    expect(isAppPath("/ai")).toBe(true)
    expect(isAppPath("/chat")).toBe(true)
    expect(isAppPath("/chat/conv_01j9xk3m4np6q7r8s9t0v1w2x3")).toBe(true)
    expect(isAppPath("/settings/members")).toBe(true)
  })

  it("does not match a path that merely starts with the same letters", () => {
    expect(isAppPath("/aim")).toBe(false)
    expect(isAppPath("/chatter")).toBe(false)
    expect(isAppPath("/accountant")).toBe(false)
    expect(isAppPath("/projectsx")).toBe(false)
  })

  it("puts the account's pages behind the session gate", () => {
    expect(ACCOUNT_ROUTES).toEqual({
      profile: "/account",
      security: "/account/security",
    })
    expect(isAppPath(ACCOUNT_ROUTES.profile)).toBe(true)
    expect(isAppPath(ACCOUNT_ROUTES.security)).toBe(true)
  })

  it("leaves the marketing site public", () => {
    expect(isAppPath("/")).toBe(false)
    expect(isAppPath("/pricing")).toBe(false)
    expect(isAppPath(docsPath("quickstart"))).toBe(false)
  })

  it("leaves the Terms and the Privacy Policy public", () => {
    expect(LEGAL_ROUTES).toEqual({ terms: "/terms", privacy: "/privacy" })
    for (const path of Object.values(LEGAL_ROUTES)) {
      expect(isAppPath(path), path).toBe(false)
      expect(isAuthPath(path), path).toBe(false)
      expect(isMarketingPath(path), path).toBe(true)
    }
  })

  it("leaves the design-system gallery outside the session gate", () => {
    expect(isAppPath(DESIGN_SYSTEM_ROUTE)).toBe(false)
    expect(isAuthPath(DESIGN_SYSTEM_ROUTE)).toBe(false)
  })
})

describe("isAuthPath", () => {
  it("covers the pages that hand out a session", () => {
    expect(isAuthPath("/sign-in")).toBe(true)
    expect(isAuthPath("/sign-up")).toBe(true)
    expect(isAuthPath("/dashboard")).toBe(false)
  })

  it("covers the emailed-link pages too", () => {
    expect(isAuthPath("/verify")).toBe(true)
    expect(isAuthPath("/reset")).toBe(true)
    expect(isAuthPath("/invite/one-time-token")).toBe(true)
    expect(isAppPath("/verify")).toBe(false)
    expect(isAppPath("/invite/one-time-token")).toBe(false)
    expect(isMarketingPath("/reset")).toBe(false)
    expect(isMarketingPath("/invite/one-time-token")).toBe(false)
  })
})

describe("isMarketingPath", () => {
  it("is everything that is neither an app surface nor an auth page", () => {
    expect(isMarketingPath("/")).toBe(true)
    expect(isMarketingPath("/pricing")).toBe(true)
    expect(isMarketingPath("/docs/quickstart")).toBe(true)
    expect(isMarketingPath("/sign-in")).toBe(false)
    expect(isMarketingPath("/settings")).toBe(false)
  })
})

describe("signInUrl", () => {
  it("carries where the visitor was headed", () => {
    expect(signInUrl("/projects?state=archived")).toBe(
      "/sign-in?next=%2Fprojects%3Fstate%3Darchived"
    )
    // Scope 01's web auth boundary row, verbatim.
    expect(signInUrl("/settings/members")).toBe(
      "/sign-in?next=%2Fsettings%2Fmembers"
    )
  })

  it("drops a `next` that could leave this origin", () => {
    expect(signInUrl("//evil.example.com")).toBe("/sign-in")
    expect(signInUrl("/\\evil.example.com")).toBe("/sign-in")
    expect(signInUrl("https://evil.example.com")).toBe("/sign-in")
    expect(signInUrl()).toBe("/sign-in")
  })
})

describe("signUpUrl", () => {
  it("carries a safe `next` and drops any other", () => {
    expect(signUpUrl(invitePath("tok_en-1"))).toBe(
      "/sign-up?next=%2Finvite%2Ftok_en-1"
    )
    expect(signUpUrl("//evil.example")).toBe("/sign-up")
    expect(signUpUrl(null)).toBe("/sign-up")
  })
})

describe("invitePath", () => {
  it("puts the token in the last segment, encoded", () => {
    expect(invitePath("abc_DEF-123")).toBe("/invite/abc_DEF-123")
    expect(invitePath("a/b")).toBe("/invite/a%2Fb")
  })
})

describe("safeNextPath", () => {
  it("keeps a path on this origin, query and all", () => {
    expect(safeNextPath("/settings/members")).toBe("/settings/members")
    expect(safeNextPath("/projects?state=archived")).toBe(
      "/projects?state=archived"
    )
  })

  it("drops anything a browser could read as another host", () => {
    for (const next of [
      "//evil.example",
      "/\\evil.example",
      "https://evil.example",
      "javascript:alert(1)",
      "evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
    ]) {
      expect(safeNextPath(next), next).toBeNull()
    }
  })

  it("treats nothing as nothing", () => {
    expect(safeNextPath()).toBeNull()
    expect(safeNextPath(null)).toBeNull()
    expect(safeNextPath("")).toBeNull()
  })
})

describe("nextOrHome", () => {
  it("returns to a safe `next` after sign-in", () => {
    expect(nextOrHome("/settings/members")).toBe("/settings/members")
    expect(nextOrHome("/invite/tok_en-1")).toBe("/invite/tok_en-1")
  })

  it("falls back to the dashboard for scope 01's three unsafe values", () => {
    expect(HOME_ROUTE).toBe("/dashboard")
    expect(nextOrHome("//evil.example")).toBe("/dashboard")
    expect(nextOrHome("/\\evil.example")).toBe("/dashboard")
    expect(nextOrHome("https://evil.example/settings")).toBe("/dashboard")
    expect(nextOrHome(null)).toBe("/dashboard")
  })

  it("never sends a new session back to the pages that hand one out", () => {
    expect(nextOrHome("/sign-in")).toBe("/dashboard")
    expect(nextOrHome("/sign-up?next=%2Fprojects")).toBe("/dashboard")
    expect(nextOrHome("/sign-inside")).toBe("/sign-inside")
  })
})

describe("the settings and Project routes", () => {
  it("names the settings pages, all app paths", () => {
    expect(SETTINGS_ROUTES).toEqual({
      general: "/settings",
      members: "/settings/members",
      billing: "/settings/billing",
      auditLog: "/settings/audit-log",
      serviceTokens: "/settings/service-tokens",
    })
    for (const path of Object.values(SETTINGS_ROUTES)) {
      expect(isAppPath(path)).toBe(true)
    }
  })

  it("addresses a Project by its id alone, with its settings beneath it", () => {
    const id = "proj_01j9xk3m4np6q7r8s9t0v1w2x3"
    expect(projectPath(id)).toBe(`/projects/${id}`)
    expect(projectSettingsPath(id)).toBe(`/projects/${id}/settings`)
  })

  it("encodes an id that is not one, so it cannot leave the segment", () => {
    expect(projectPath("../settings")).toBe("/projects/..%2Fsettings")
    expect(conversationPath("../ai")).toBe("/chat/..%2Fai")
  })

  it("addresses a conversation by its id alone", () => {
    const id = "conv_01j9xk3m4np6q7r8s9t0v1w2x3"
    expect(conversationPath(id)).toBe(`/chat/${id}`)
  })

  it("keeps the archived Projects and the create dialog on the list route", () => {
    expect(ARCHIVED_PROJECTS_ROUTE).toBe("/projects?state=archived")
    expect(NEW_PROJECT_ROUTE).toBe("/projects?create=1")
  })

  it("writes the audit log's filters in one fixed order, skipping empty ones", () => {
    expect(auditLogPath()).toBe("/settings/audit-log")
    expect(
      auditLogPath({
        to: "2026-09-26T00:00:00.000Z",
        event: "member.invited",
        actor: "",
      })
    ).toBe(
      "/settings/audit-log?event=member.invited&to=2026-09-26T00%3A00%3A00.000Z"
    )
  })
})

/**
 * The route-table test (ADR-006): `lib/routes.ts` against the registry's Web
 * names table, which is the single definition, both ways, so a route missing
 * from either side fails; and `RESERVED_SLUGS` derived from the same list
 * and the host's own segments (`HOST_SEGMENTS`). Whether each route's page
 * exists is `app/route-table.test.tsx`'s.
 */

const REPO = join(dirname(fileURLToPath(import.meta.url)), "../../..")
const REGISTRY = "docs/architecture/00-registry.md"

function cellsOf(line: string): string[] {
  const trimmed = line.trim()
  if (!trimmed.startsWith("|")) return []
  return trimmed
    .slice(1, trimmed.endsWith("|") ? -1 : undefined)
    .split("|")
    .map((cell) => cell.trim())
}

/**
 * The paths of the registry's route table — the markdown table whose header
 * starts `Route | Group` — in its order: the backticked path of each row.
 */
function registryRoutes(): string[] {
  const lines = readFileSync(join(REPO, REGISTRY), "utf8").split(/\r?\n/)
  const at = lines.findIndex((line) => {
    const [route, group] = cellsOf(line)
    return route === "Route" && group === "Group"
  })
  if (at < 0) return []
  const paths: string[] = []
  // The header, then the `| --- |` rule, then rows until the table ends.
  for (let row = at + 2; cellsOf(lines[row] ?? "").length > 0; row += 1) {
    const [route = ""] = cellsOf(lines[row] ?? "")
    paths.push(...[...route.matchAll(/`([^`]+)`/g)].map((match) => match[1]!))
  }
  return paths
}

function firstSegment(path: string): string | undefined {
  return path.split("/").find(Boolean)
}

describe("the route table (ADR-006)", () => {
  it("holds every row of the registry's route table, in its order, and nothing else", () => {
    const rows = registryRoutes()
    expect(rows.length).toBeGreaterThan(10)
    expect([...ROUTE_TABLE]).toEqual(rows)
  })

  it("names no path that is not a row: every constant and builder resolves to one", () => {
    const id = "proj_01j9xk3m4np6q7r8s9t0v1w2x3"
    const pathOf = (url: string) => url.split(/[?#]/)[0] ?? url
    const rows = new Set(ROUTE_TABLE)
    const named: [path: string, row: string][] = [
      ...Object.values(MARKETING_ROUTES).map((path): [string, string] => [
        path,
        path === MARKETING_ROUTES.docs ? "/docs/:slug*" : path,
      ]),
      ...Object.values(LEGAL_ROUTES).map((path): [string, string] => [
        path,
        path,
      ]),
      ...Object.values(APP_ROUTES).map((path): [string, string] => [
        path,
        path,
      ]),
      ...Object.values(SETTINGS_ROUTES).map((path): [string, string] => [
        path,
        path,
      ]),
      ...Object.values(ACCOUNT_ROUTES).map((path): [string, string] => [
        path,
        path,
      ]),
      [HOME_ROUTE, "/dashboard"],
      [DESIGN_SYSTEM_ROUTE, "/design-system"],
      [ARCHIVED_PROJECTS_ROUTE, "/projects"],
      [NEW_PROJECT_ROUTE, "/projects"],
      [INVITE_MEMBERS_ROUTE, "/settings/members"],
      [ACCOUNT_DELETED_ROUTE, "/sign-in"],
      [SIGNED_OUT_EVERYWHERE_ROUTE, "/sign-in"],
      [VERIFY_EXPIRED_ROUTE, "/verify"],
      [auditLogPath({ event: "member.invited" }), "/settings/audit-log"],
      ...Object.values(AUTH_ROUTES)
        .filter((path) => path !== AUTH_ROUTES.invite)
        .map((path): [string, string] => [path, path]),
      [invitePath("tok_en"), "/invite/:token"],
      [projectPath(id), "/projects/:projectId"],
      [projectSettingsPath(id), "/projects/:projectId/settings"],
      [
        conversationPath("conv_01j9xk3m4np6q7r8s9t0v1w2x3"),
        "/chat/:conversationId",
      ],
    ]
    for (const [url, row] of named) {
      expect(rows.has(row), `${url} → ${row}`).toBe(true)
      const pattern = new RegExp(
        `^${row.replace(/\/:[a-zA-Z]+\*/g, "(?:/.*)?").replace(/:[a-zA-Z]+/g, "[^/]+")}$`
      )
      expect(pathOf(url), url).toMatch(pattern)
    }
  })

  it("derives RESERVED_SLUGS: every first segment of the table, then the host's, and nothing else", () => {
    const derived = [
      ...new Set([
        ...ROUTE_TABLE.flatMap((path) => {
          const segment = firstSegment(path)
          return segment ? [segment] : []
        }),
        ...HOST_SEGMENTS,
      ]),
    ]
    expect([...RESERVED_SLUGS]).toEqual(derived)
  })

  it("reserves the API prefix the web host rewrites to the API", () => {
    // `next.config.ts` sends `/api/v1/*` to the API from this origin, so
    // `api` is served though the table has no row for it.
    expect(HOST_SEGMENTS).toEqual([API_PREFIX])
    expect(API_BASE_PATH.startsWith(`/${API_PREFIX}/`)).toBe(true)
    expect(RESERVED_SLUGS).toContain(API_PREFIX)
    // It is no page, so the table may not claim it too.
    expect(ROUTE_TABLE.map(firstSegment)).not.toContain(API_PREFIX)
  })
})
