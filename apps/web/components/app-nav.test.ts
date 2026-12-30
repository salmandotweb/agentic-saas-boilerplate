import { describe, expect, it } from "vitest"

import { APP_ROUTES, isAppPath } from "@/lib/routes"

import { APP_NAV, APP_NAV_PINNED, isNavItemActive } from "./app-nav"

describe("APP_NAV", () => {
  it("lists the sidebar's sections in order, each an app route", () => {
    expect(APP_NAV.map((item) => item.label)).toEqual([
      "Dashboard",
      "Projects",
      "AI",
      "Chat",
    ])
    for (const item of [...APP_NAV, ...APP_NAV_PINNED]) {
      expect(isAppPath(item.href), item.href).toBe(true)
    }
  })

  it("pins Settings to the bottom, away from the working set", () => {
    expect(APP_NAV_PINNED.map((item) => item.href)).toEqual([
      APP_ROUTES.settings,
    ])
  })
})

describe("isNavItemActive", () => {
  it("marks a section for its route and anything under it", () => {
    expect(isNavItemActive("/projects/proj_1", "/projects")).toBe(true)
    expect(isNavItemActive("/projects", "/projects")).toBe(true)
    expect(isNavItemActive("/chat/conv_1", "/chat")).toBe(true)
  })

  it("does not mark a section for a path that merely starts with its letters", () => {
    expect(isNavItemActive("/projectsx", "/projects")).toBe(false)
    expect(isNavItemActive("/aim", "/ai")).toBe(false)
  })
})
