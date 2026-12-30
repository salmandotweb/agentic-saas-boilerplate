import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { APP_NAME } from "@acme/shared/constants/app"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, describe, expect, it, vi } from "vitest"

import GlobalError from "./global-error"

/**
 * `app/global-error.tsx` replaces the root layout when the layout itself
 * fails, so it is a whole document: its own `<html>` and `<body>`, the fonts,
 * the theme, and the panel `app/error.tsx` draws, with the reference and a
 * retry that works. Rendered here as a document — on the server to a string,
 * and in the browser over `document` itself.
 */

// Class names as `next/font` writes them: opaque, so nothing merges them.
vi.mock("./fonts", () => ({
  fontSans: { variable: "__variable_sans" },
  fontMono: { variable: "__variable_mono" },
}))

const failure = () =>
  Object.assign(new Error("the layout failed"), { digest: "3052491187" })

let root: Root | null = null

/** The boundary as the browser shows it: React owning the whole document. */
function show(retry = vi.fn()) {
  root = createRoot(document)
  act(() => root!.render(<GlobalError error={failure()} retry={retry} />))
  return retry
}

afterEach(() => {
  act(() => root?.unmount())
  root = null
  document.documentElement.className = ""
  localStorage.clear()
  vi.unstubAllGlobals()
})

describe("the global error boundary", () => {
  it("is a Client Component, as every error boundary must be", () => {
    const source = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "global-error.tsx"),
      "utf8"
    )
    expect(source.startsWith('"use client"')).toBe(true)
    // The stylesheet is its own to bring: the layout that imports it is gone.
    expect(source).toContain('import "@acme/ui/globals.css"')
    expect(source).not.toMatch(/unstable_retry/)
  })

  it("renders a whole document of its own, in the app's fonts", () => {
    const html = renderToString(
      <GlobalError error={failure()} retry={vi.fn()} />
    )

    expect(html).toMatch(/^<html lang="en"/)
    expect(html).toContain("<body")
    expect(html).toContain("__variable_sans")
    expect(html).toContain("__variable_mono")
    expect(html).toContain("This page did not load")
    expect(html).toContain("3052491187")
    // Light on the server, which knows no theme.
    expect(html).not.toMatch(/<html[^>]*\bdark\b/)
  })

  it("says what happened, quotes the reference and retries", () => {
    const retry = show()

    const alert = document.querySelector('[role="alert"]')
    expect(alert).toHaveTextContent("This page did not load")
    expect(alert).toHaveTextContent("Reference 3052491187")
    expect(document.title).toBe(`Something broke · ${APP_NAME}`)
    expect(document.documentElement).toHaveAttribute("lang", "en")
    // A page of its own, so the panel sits in the `<main>` landmark.
    expect(document.querySelectorAll("main")).toHaveLength(1)

    const again = Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent === "Try again"
    )
    act(() => again!.click())
    expect(retry).toHaveBeenCalledOnce()
  })

  it("draws in the theme this browser last chose, with no provider to ask", () => {
    localStorage.setItem("theme", "dark")
    show()
    expect(document.documentElement).toHaveClass("dark")
  })

  it("draws light when the browser chose light", () => {
    localStorage.setItem("theme", "light")
    show()
    expect(document.documentElement).not.toHaveClass("dark")
  })
})
