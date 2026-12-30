"use client"

import { useSyncExternalStore } from "react"

/** The key `next-themes` keeps the reader's choice under in this browser. */
const THEME_KEY = "theme"
const DARK_QUERY = "(prefers-color-scheme: dark)"

/**
 * Whether to draw dark, for a document the theme provider does not reach:
 * `app/global-error.tsx` replaces the root layout, and with it the provider
 * and the script that puts the class on `<html>`. The answer is the theme
 * this browser last chose — `next-themes`' own copy — and, with none chosen
 * or with "system", what the device asks for. Light on the server, which
 * knows neither.
 */
export function useStoredDarkTheme(): boolean {
  return useSyncExternalStore(subscribe, readsDark, () => false)
}

function systemPreference(): MediaQueryList | null {
  return typeof window.matchMedia === "function"
    ? window.matchMedia(DARK_QUERY)
    : null
}

function subscribe(onChange: () => void): () => void {
  const media = systemPreference()
  media?.addEventListener("change", onChange)
  return () => media?.removeEventListener("change", onChange)
}

function readsDark(): boolean {
  const stored = storedTheme()
  if (stored === "dark") return true
  if (stored === "light") return false
  return systemPreference()?.matches ?? false
}

/** A browser may refuse storage altogether; the device then decides. */
function storedTheme(): string | null {
  try {
    return window.localStorage.getItem(THEME_KEY)
  } catch {
    return null
  }
}
