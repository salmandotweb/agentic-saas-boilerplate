import { act, isValidElement, type ReactElement, type ReactNode } from "react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import RootLayout from "./layout"
import { Providers } from "./providers"

/**
 * Scope 08's "Theme with system, light and dark" row: later loads in a
 * browser paint in its theme with no flash. `next-themes` keeps the choice in
 * this browser (`localStorage`, key `theme`), and the server's HTML opens the
 * body with its script, which puts the class on `<html>` before any of the
 * page is parsed, let alone painted; hydration then leaves it alone. With
 * nothing stored, the system's preference decides (`defaultTheme="system"`).
 *
 * The script is run here as the browser runs it — the first thing in the
 * body, before React — and the page is then hydrated over the server's HTML.
 */

vi.mock("next/font/local", () => ({
  default: () => ({ variable: "font-sans-variable" }),
}))
vi.mock("next/font/google", () => ({
  Geist_Mono: () => ({ variable: "font-mono-variable" }),
}))

/** What the system prefers, as `prefers-color-scheme` answers. */
let systemPrefersDark = false

beforeEach(() => {
  systemPrefersDark = false
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query === "(prefers-color-scheme: dark)" && systemPrefersDark,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      // next-themes still subscribes the old way.
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }))
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.documentElement.className = ""
  document.documentElement.removeAttribute("style")
  document.body.innerHTML = ""
  localStorage.clear()
})

function page(): ReactElement {
  return (
    <Providers>
      <main>The page</main>
    </Providers>
  )
}

/**
 * The server's HTML for the page, in a body of its own, and the inline
 * script it opens with run as the browser runs it: before anything after it
 * is parsed, so before the first paint.
 */
function loadServerHtml(): HTMLElement {
  const container = document.createElement("div")
  container.innerHTML = renderToString(page())
  document.body.append(container)

  const first = container.firstElementChild
  expect(first?.tagName, "the theme script comes before the page").toBe(
    "SCRIPT"
  )
  // The page's own inline script, run as the browser runs it.
  new Function(first!.textContent ?? "")()
  return container
}

/** Hydrates the server's HTML and runs every effect, as the page does. */
async function hydrate(container: HTMLElement) {
  const recoverable = vi.fn()
  await act(async () => {
    hydrateRoot(container, page(), { onRecoverableError: recoverable })
  })
  expect(recoverable, "hydration kept the server's HTML").not.toHaveBeenCalled()
}

function htmlTheme() {
  const { classList, style } = document.documentElement
  return {
    dark: classList.contains("dark"),
    light: classList.contains("light"),
    colorScheme: style.colorScheme,
  }
}

describe("a later load in a browser that chose dark", () => {
  it("paints dark from the first frame, on a system that prefers light, and hydration keeps it", async () => {
    localStorage.setItem("theme", "dark")

    const container = loadServerHtml()
    expect(htmlTheme()).toEqual({
      dark: true,
      light: false,
      colorScheme: "dark",
    })

    await hydrate(container)
    expect(htmlTheme()).toEqual({
      dark: true,
      light: false,
      colorScheme: "dark",
    })
    // The browser's own copy is what painted it; nothing rewrote it.
    expect(localStorage.getItem("theme")).toBe("dark")
  })
})

describe("a later load in a browser that chose light", () => {
  it("paints light from the first frame, on a system that prefers dark", async () => {
    systemPrefersDark = true
    localStorage.setItem("theme", "light")

    const container = loadServerHtml()
    expect(htmlTheme()).toEqual({
      dark: false,
      light: true,
      colorScheme: "light",
    })

    await hydrate(container)
    expect(htmlTheme().dark).toBe(false)
  })
})

describe("a browser with no theme stored", () => {
  it.each([
    [true, "dark"],
    [false, "light"],
  ] as const)(
    "follows the system (dark: %s) from the first frame",
    (prefersDark, theme) => {
      systemPrefersDark = prefersDark

      loadServerHtml()

      expect(document.documentElement.classList.contains(theme)).toBe(true)
      expect(document.documentElement.style.colorScheme).toBe(theme)
    }
  )
})

describe("the root layout", () => {
  /** The elements the layout renders, by tag or component. */
  function child(element: ReactElement, type: unknown): ReactElement {
    const found = ([] as ReactNode[])
      .concat((element.props as { children?: ReactNode }).children)
      .find((node) => isValidElement(node) && node.type === type)
    expect(found, String(type)).toBeDefined()
    return found as ReactElement
  }

  it("lets the script's class on <html> stand through hydration, and mounts the theme in every page", () => {
    const html = RootLayout({ children: <main /> })

    // The class the script wrote is not the server's: without this React
    // reports a mismatch on <html>.
    expect(html.type).toBe("html")
    expect(html.props).toMatchObject({ suppressHydrationWarning: true })

    const body = child(html, "body")
    child(body, Providers)
  })
})
