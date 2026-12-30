"use client"

import { useCallback, useEffect, useRef, useSyncExternalStore } from "react"

import type { Theme } from "./contrast"

/**
 * The gallery's own light/dark switch. It flips the class `next-themes` put
 * on `<html>` while the gallery is open and puts it back when it closes, and
 * never calls `setTheme`: reviewing the dark palette must not change the
 * theme the reviewer chose for the product (`next-themes`' local copy, and
 * `user_preferences.theme` behind it).
 *
 * The theme shown is read from `<html>` itself, so the switch agrees with
 * the page whether the gallery or `next-themes` set it last. On the server
 * it is unknown (`null`).
 */
export function useGalleryTheme(): readonly [
  Theme | null,
  (theme: Theme) => void,
] {
  const theme = useSyncExternalStore(subscribe, readTheme, () => null)
  const before = useRef<Snapshot | null>(null)

  useEffect(
    () => () => {
      if (before.current) restore(before.current)
    },
    []
  )

  const show = useCallback((next: Theme) => {
    const root = document.documentElement
    before.current ??= snapshot(root)
    root.classList.toggle("dark", next === "dark")
    root.classList.toggle("light", next === "light")
    root.style.colorScheme = next
  }, [])

  return [theme, show] as const
}

type Snapshot = { dark: boolean; light: boolean; colorScheme: string }

function snapshot(root: HTMLElement): Snapshot {
  return {
    dark: root.classList.contains("dark"),
    light: root.classList.contains("light"),
    colorScheme: root.style.colorScheme,
  }
}

function restore(saved: Snapshot): void {
  const root = document.documentElement
  root.classList.toggle("dark", saved.dark)
  root.classList.toggle("light", saved.light)
  root.style.colorScheme = saved.colorScheme
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  })
  return () => observer.disconnect()
}

function readTheme(): Theme {
  return document.documentElement.classList.contains("dark") ? "dark" : "light"
}
