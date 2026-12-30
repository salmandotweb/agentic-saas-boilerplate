import { renderHook } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  isApplePlatform,
  paletteShortcutLabel,
  usePaletteShortcut,
} from "./use-palette-shortcut"

afterEach(() => {
  vi.restoreAllMocks()
})

describe("isApplePlatform", () => {
  it.each([
    [{ userAgentData: { platform: "macOS" } }, true],
    [{ platform: "MacIntel" }, true],
    [{ platform: "iPhone" }, true],
    [{ platform: "", userAgent: "Mozilla/5.0 (iPad; CPU OS 17_0)" }, true],
    [{ userAgentData: { platform: "Windows" }, platform: "MacIntel" }, false],
    [{ platform: "Win32" }, false],
    [{ platform: "Linux x86_64" }, false],
    // Every browser's user agent says AppleWebKit; that is not a Mac.
    [
      { platform: "", userAgent: "Mozilla/5.0 (X11) AppleWebKit/537.36" },
      false,
    ],
    [{}, false],
  ])("reads %o as Apple: %s", (hints, apple) => {
    expect(isApplePlatform(hints)).toBe(apple)
  })
})

describe("usePaletteShortcut", () => {
  it("spells the palette's shortcut for this platform's keyboard", () => {
    expect(paletteShortcutLabel(true)).toBe("⌘K")
    expect(paletteShortcutLabel(false)).toBe("Ctrl K")

    vi.spyOn(navigator, "platform", "get").mockReturnValue("Win32")
    expect(renderHook(() => usePaletteShortcut()).result.current).toBe("Ctrl K")

    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel")
    expect(renderHook(() => usePaletteShortcut()).result.current).toBe("⌘K")
  })
})
