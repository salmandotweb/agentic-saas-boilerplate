"use client"

import { useSyncExternalStore } from "react"

/** What a browser says about the platform it runs on. */
type PlatformHints = {
  platform?: string
  userAgent?: string
  userAgentData?: { platform?: string }
}

const APPLE = /mac|iphone|ipad|ipod/i

/**
 * Whether the browser runs on an Apple platform, where the palette opens with
 * ⌘K rather than Ctrl K. `userAgentData` first, where the browser has it,
 * then the older `platform`, then the user agent string.
 */
export function isApplePlatform(hints: PlatformHints): boolean {
  const platform =
    hints.userAgentData?.platform || hints.platform || hints.userAgent || ""
  return APPLE.test(platform)
}

/** The palette's shortcut as this platform's keyboard spells it. */
export function paletteShortcutLabel(apple: boolean): string {
  return apple ? "⌘K" : "Ctrl K"
}

function subscribe() {
  // The platform never changes while the page is open.
  return () => {}
}

/**
 * The palette's shortcut for this browser: "⌘K" on a Mac, iPhone or iPad,
 * "Ctrl K" elsewhere. The server and the first client render say "Ctrl K",
 * so hydration matches; the browser's own answer follows at once.
 */
export function usePaletteShortcut(): string {
  const apple = useSyncExternalStore(
    subscribe,
    () => isApplePlatform(navigator as PlatformHints),
    () => false
  )
  return paletteShortcutLabel(apple)
}
