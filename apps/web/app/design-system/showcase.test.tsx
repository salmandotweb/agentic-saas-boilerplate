import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { ThemeProvider, useTheme } from "next-themes"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { GALLERY_COMPONENTS, GALLERY_SECTIONS, galleryProbe } from "./gallery"
import { Showcase } from "./showcase"

/**
 * The gallery as a reviewer meets it: every section of its table of
 * contents, every `packages/ui` component in the section `gallery.ts` names,
 * every control reachable from the keyboard with a name, its toasts on the
 * product's own Toaster, and a theme switch that leaves the saved theme alone.
 */

vi.mock("next/navigation", () => ({
  usePathname: () => "/design-system",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))

beforeAll(() => {
  // jsdom has none of these; the Sidebar primitive, the scroll area and the
  // command list (which scrolls its selected item into view) ask.
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.getAnimations = vi.fn(() => [])
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      // next-themes still subscribes the old way.
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }))
  )
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
})

afterEach(() => {
  document.documentElement.className = ""
  document.documentElement.removeAttribute("style")
  localStorage.clear()
})

function section(id: string): HTMLElement {
  const element = document.getElementById(id)
  if (!element) throw new Error(`No section #${id}`)
  return element
}

describe("the gallery", () => {
  // This is a complete gallery render, not a performance budget. Under the
  // concurrent monorepo checks, its first accessible-tree calculation can
  // exceed Vitest's default five seconds as the specimen inventory grows.
  it("renders every section of its table of contents, linked from the header", () => {
    render(<Showcase />)
    const nav = screen.getByRole("navigation", { name: "Gallery sections" })
    // Collect the links once: repeating getByRole walks the growing gallery's
    // computed styles for each section under the full concurrent test run.
    const links = within(nav).getAllByRole("link")
    expect(links).toHaveLength(GALLERY_SECTIONS.length)

    for (const { id, label } of GALLERY_SECTIONS) {
      expect(section(id).tagName).toBe("SECTION")
      const matching = links.filter(
        (link) => link.getAttribute("href") === `#${id}`
      )
      expect(matching).toHaveLength(1)
      expect(matching[0]).toHaveAccessibleName(label)
    }
  }, 15_000)

  it("shows every packages/ui component in the section gallery.ts names", () => {
    render(<Showcase />)

    const missing = Object.entries(GALLERY_COMPONENTS)
      .filter(
        ([name, { section: id }]) =>
          section(id).querySelector(galleryProbe(name)) === null
      )
      .map(([name, { section: id }]) => `${name} in #${id}`)

    expect(missing).toEqual([])
  })

  // This traverses the complete gallery's accessible tree for every role —
  // several seconds alone, and past 15s under a loaded full-suite run. The
  // limit is for a hung render, not a budget.
  it("names every control a keyboard can reach", () => {
    render(<Showcase />)

    for (const role of [
      "button",
      "link",
      "checkbox",
      "switch",
      "radio",
      "tab",
      "textbox",
      "combobox",
    ] as const) {
      const all = screen.getAllByRole(role)
      const named = screen.getAllByRole(role, { name: /\S/ })
      expect(named.length, `every ${role} has a name`).toBe(all.length)
    }
  }, 45_000)

  it("keeps every enabled control in the tab order, one stop per radio group and tab list", () => {
    render(<Showcase />)
    const main = document.getElementById("gallery")!

    const skipped = Array.from(
      main.querySelectorAll<HTMLElement>(
        "a[href], button:not([disabled]), input:not([disabled]):not([type=hidden]), textarea:not([disabled]), [role=switch], [role=checkbox], [role=combobox]"
      )
    ).filter(
      (element) =>
        element.tabIndex < 0 &&
        !element.closest(
          "[role=radiogroup], [role=tablist], [aria-hidden=true]"
        ) &&
        element.getAttribute("aria-disabled") !== "true" &&
        !element.hasAttribute("data-disabled")
    )
    expect(skipped.map((element) => element.outerHTML.slice(0, 80))).toEqual([])

    for (const group of main.querySelectorAll(
      "[role=radiogroup], [role=tablist]"
    )) {
      const stops = Array.from(
        group.querySelectorAll<HTMLElement>("[role=radio], [role=tab]")
      ).filter((item) => item.tabIndex === 0)
      expect(stops, group.getAttribute("aria-label") ?? "a group").toHaveLength(
        1
      )
    }
  })

  it("moves between tabs with the arrow keys", async () => {
    render(<Showcase />)
    const tabs = within(section("tabs")).getAllByRole("tab")
    const [overview, members] = tabs

    act(() => overview!.focus())
    fireEvent.keyDown(overview!, { key: "ArrowRight" })

    await waitFor(() => expect(members).toHaveFocus())
  })

  it("moves between radios with the arrow keys, choosing as it goes", async () => {
    render(<Showcase />)
    const roles = within(section("forms")).getAllByRole("radio", {
      name: /admin|member|viewer/i,
    })
    const chosen = roles.find(
      (radio) => radio.getAttribute("aria-checked") === "true"
    )!

    act(() => chosen.focus())
    fireEvent.keyDown(chosen, { key: "ArrowDown" })

    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute("aria-checked", "true")
    )
    expect(document.activeElement).not.toBe(chosen)
  })

  it("opens a dialog with focus inside it, and Escape hands focus back", async () => {
    render(<Showcase />)
    const trigger = within(section("overlays")).getByRole("button", {
      name: "Rename project",
    })

    act(() => trigger.focus())
    fireEvent.click(trigger)
    const dialog = await screen.findByRole("dialog", { name: /Rename/ })
    await waitFor(() =>
      expect(dialog).toContainElement(document.activeElement as HTMLElement)
    )

    fireEvent.keyDown(document.activeElement!, { key: "Escape" })

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())
  })
})

describe("the gallery's primitives, from the keyboard", () => {
  // Scope 10's "every primitive in the gallery is keyboard-operable": each
  // overlay and control that takes focus, driven by the keys a reader uses.
  // A native button opens its popup on Enter or Space in a browser, which
  // jsdom does not simulate, so a trigger is held to being one and pressed.

  it("opens the dropdown menu, arrows through its items, and Escape hands focus back", async () => {
    render(<Showcase />)
    const trigger = within(section("overlays")).getByRole("button", {
      name: "Project actions",
    })
    expect(trigger.tagName).toBe("BUTTON")

    act(() => trigger.focus())
    fireEvent.click(trigger)
    const menu = await screen.findByRole("menu")
    const [settings, invite] = within(menu).getAllByRole("menuitem")
    await waitFor(() => expect(settings).toHaveFocus())

    fireEvent.keyDown(settings!, { key: "ArrowDown" })
    await waitFor(() => expect(invite).toHaveFocus())
    fireEvent.keyDown(invite!, { key: "ArrowUp" })
    await waitFor(() => expect(settings).toHaveFocus())

    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it("opens the select with the arrow keys, moves through its options, and picks one with Enter", async () => {
    render(<Showcase />)
    const trigger = within(section("forms")).getByRole("combobox", {
      name: "Model",
    })
    expect(trigger.tagName).toBe("BUTTON")
    const before = trigger.textContent

    act(() => trigger.focus())
    fireEvent.keyDown(trigger, { key: "ArrowDown" })
    // It opens on the chosen option, not the first.
    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute("aria-selected", "true")
    )
    const chosen = document.activeElement!
    expect(chosen).toHaveAttribute("role", "option")

    fireEvent.keyDown(chosen, { key: "ArrowDown" })
    await waitFor(() => expect(document.activeElement).not.toBe(chosen))
    const next = document.activeElement!
    expect(next).toHaveAttribute("role", "option")
    fireEvent.keyDown(next, { key: "Enter" })

    await waitFor(() =>
      expect(trigger).toHaveAttribute("aria-expanded", "false")
    )
    await waitFor(() => expect(trigger).toHaveFocus())
    // The trigger now names the option picked (its chevron aside).
    expect(trigger.textContent).toContain(next.textContent)
    expect(trigger.textContent).not.toBe(before)
  })

  it("moves through the inline palette with the arrow keys from its search field", async () => {
    render(<Showcase />)
    const palette = section("command")
    const search = within(palette).getAllByRole("combobox")[0]!
    const options = within(palette).getAllByRole("option")
    const selected = () =>
      options.filter(
        (option) => option.getAttribute("aria-selected") === "true"
      )

    act(() => search.focus())
    expect(selected()).toEqual([options[0]])
    fireEvent.keyDown(search, { key: "ArrowDown" })
    await waitFor(() => expect(selected()).toEqual([options[1]]))
    fireEvent.keyDown(search, { key: "ArrowUp" })
    await waitFor(() => expect(selected()).toEqual([options[0]]))
    // Focus stays in the field the reader is typing in.
    expect(search).toHaveFocus()
  })

  it("opens the palette dialog with focus in its search field, and Escape hands focus back", async () => {
    render(<Showcase />)
    const opener = within(section("command")).getByRole("button", {
      name: "Open the palette",
    })

    act(() => opener.focus())
    fireEvent.click(opener)
    const dialog = await screen.findByRole("dialog")
    await waitFor(() =>
      expect(document.activeElement).toBe(within(dialog).getByRole("combobox"))
    )

    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it("opens the sheet with focus inside it, and Escape hands focus back", async () => {
    render(<Showcase />)
    const trigger = within(section("overlays")).getByRole("button", {
      name: "Open project details",
    })

    act(() => trigger.focus())
    fireEvent.click(trigger)
    const sheet = await screen.findByRole("dialog", {
      name: "Checkout v2",
    })
    await waitFor(() =>
      expect(sheet).toContainElement(document.activeElement as HTMLElement)
    )

    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await waitFor(() => expect(trigger).toHaveFocus())
  })

  it.each([
    ["switch", "Weekly summary"],
    ["checkbox", "Email me when an invitation expires"],
  ] as const)("toggles the %s with Space", async (role, name) => {
    render(<Showcase />)
    const control = within(section("forms")).getByRole(role, { name })
    const was = control.getAttribute("aria-checked")

    act(() => control.focus())
    expect(control).toHaveFocus()
    fireEvent.keyDown(control, { key: " " })
    fireEvent.keyUp(control, { key: " " })

    await waitFor(() =>
      expect(control).toHaveAttribute(
        "aria-checked",
        was === "true" ? "false" : "true"
      )
    )
  })
})

describe("the auth pages' states", () => {
  it("mount one card at a time, each behind its tab, and none on load", async () => {
    render(<Showcase />)
    const auth = section("auth")
    // An auth card takes focus when it mounts, so none may mount on load.
    expect(within(auth).queryByRole("heading", { level: 1 })).toBeNull()

    for (const tab of within(auth).getAllByRole("tab").slice(1)) {
      fireEvent.click(tab)
      await waitFor(() => expect(tab).toHaveAttribute("aria-selected", "true"))
      const panel = await waitFor(() => {
        const controlled = document.getElementById(
          tab.getAttribute("aria-controls") ?? ""
        )
        expect(controlled).not.toBeNull()
        return controlled!
      })
      expect(
        within(panel).getAllByRole("heading", { level: 1 }).length,
        tab.textContent ?? ""
      ).toBeGreaterThan(0)
    }
  })
})

describe("the gallery's toasts", () => {
  it("show on the Toaster the Feedback section mounts, in the theme on screen", async () => {
    render(<Showcase />)
    const feedback = section("feedback")

    fireEvent.click(
      within(feedback).getByRole("button", { name: "Success toast" })
    )
    const toast = await waitFor(() => {
      const shown = feedback.querySelector<HTMLElement>(
        "[data-sonner-toast][data-type=success]"
      )
      expect(shown).not.toBeNull()
      return shown!
    })
    expect(toast).toHaveTextContent("Invitation sent")
    expect(toast.closest("[data-sonner-toaster]")).toHaveAttribute(
      "data-sonner-theme",
      "light"
    )

    fireEvent.click(
      within(feedback).getByRole("button", { name: "Failure toast" })
    )
    await waitFor(() =>
      expect(
        feedback.querySelector("[data-sonner-toast][data-type=error]")
      ).toHaveTextContent("The workspace did not switch")
    )
  })
})

/** What next-themes holds, as a page beside the gallery would read it. */
function SavedTheme() {
  const { theme } = useTheme()
  return <output aria-label="Saved theme">{theme}</output>
}

describe("the gallery's theme switch", () => {
  it("shows the dark palette without writing the saved theme, and puts the page back after", async () => {
    // The product's provider, as `app/providers.tsx` mounts it, with a
    // reviewer who chose light.
    localStorage.setItem("theme", "light")
    const { rerender } = render(
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
        <Showcase />
        <SavedTheme />
      </ThemeProvider>
    )
    await waitFor(() => expect(document.documentElement).toHaveClass("light"))
    const themes = screen.getByRole("group", { name: /Gallery theme/ })

    fireEvent.click(within(themes).getByRole("button", { name: "Dark" }))

    expect(document.documentElement).toHaveClass("dark")
    expect(document.documentElement).not.toHaveClass("light")
    await waitFor(() =>
      expect(
        within(themes).getByRole("button", { name: "Dark" })
      ).toHaveAttribute("aria-pressed", "true")
    )
    expect(localStorage.getItem("theme")).toBe("light")
    expect(
      screen.getByRole("status", { name: "Saved theme" })
    ).toHaveTextContent("light")

    fireEvent.click(within(themes).getByRole("button", { name: "Light" }))
    expect(document.documentElement).not.toHaveClass("dark")

    // Leaving the gallery in dark puts the reviewer's light back.
    fireEvent.click(within(themes).getByRole("button", { name: "Dark" }))
    rerender(
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
        <SavedTheme />
      </ThemeProvider>
    )
    expect(document.documentElement).toHaveClass("light")
    expect(document.documentElement).not.toHaveClass("dark")
    expect(localStorage.getItem("theme")).toBe("light")
    expect(
      screen.getByRole("status", { name: "Saved theme" })
    ).toHaveTextContent("light")
  })
})
