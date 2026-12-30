import { renderHook } from "@testing-library/react"
import { renderToString } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"

import { useStoredDarkTheme } from "./use-stored-theme"

/** What the device asks for, as `prefers-color-scheme` answers. */
function systemPrefers(dark: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query === "(prefers-color-scheme: dark)" && dark,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  )
}

const dark = () => renderHook(() => useStoredDarkTheme()).result.current

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
})

describe("useStoredDarkTheme", () => {
  it("draws the theme this browser last chose, whatever the device asks for", () => {
    systemPrefers(false)
    localStorage.setItem("theme", "dark")
    expect(dark()).toBe(true)

    systemPrefers(true)
    localStorage.setItem("theme", "light")
    expect(dark()).toBe(false)
  })

  it("follows the device when nothing is chosen, or the choice is the system's", () => {
    systemPrefers(true)
    expect(dark()).toBe(true)
    localStorage.setItem("theme", "system")
    expect(dark()).toBe(true)

    systemPrefers(false)
    expect(dark()).toBe(false)
  })

  it("follows the device when the browser refuses storage", () => {
    systemPrefers(true)
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("denied", "SecurityError")
    })
    expect(dark()).toBe(true)
  })

  it("is light where neither is known: on the server, or with no media queries", () => {
    function Probe() {
      return <p>{useStoredDarkTheme() ? "dark" : "light"}</p>
    }
    localStorage.setItem("theme", "dark")
    expect(renderToString(<Probe />)).toContain("light")

    localStorage.clear()
    vi.stubGlobal("matchMedia", undefined)
    expect(dark()).toBe(false)
  })
})
