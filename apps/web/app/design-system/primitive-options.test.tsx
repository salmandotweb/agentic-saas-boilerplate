import { buttonVariants } from "@acme/ui/components/button"
import { EmptyState } from "@acme/ui/components/empty-state"
import { Label } from "@acme/ui/components/label"
import { PasswordInput } from "@acme/ui/components/password-input"
import {
  Table,
  TableBody,
  TableCell,
  TableRow,
} from "@acme/ui/components/table"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

/**
 * The options `packages/ui` primitives take for a screen that needs them,
 * each off by default so every caller before it draws as it did.
 */

describe("EmptyState's headingLevel", () => {
  it("keeps the title a paragraph by default, inside a page that has its own heading", () => {
    render(
      <EmptyState title="No active projects" description="One sentence." />
    )
    expect(screen.queryByRole("heading")).toBeNull()
    expect(screen.getByText("No active projects").tagName).toBe("P")
  })

  it("makes the title the page's heading where the empty state is the page", () => {
    render(
      <EmptyState
        headingLevel={1}
        title="Page not found"
        description="Search for it instead."
      />
    )
    const heading = screen.getByRole("heading", {
      level: 1,
      name: "Page not found",
    })
    expect(heading).toHaveAttribute("data-slot", "empty-state-title")
    // Drawn as the paragraph is: the empty state's title, not an h1's scale.
    const { container } = render(<EmptyState title="Page not found" />)
    expect(heading.className).toBe(
      container.querySelector('[data-slot="empty-state-title"]')?.className
    )
  })

  it.each([2, 3, 4, 5, 6] as const)("takes level %i", (level) => {
    render(<EmptyState headingLevel={level} title="Nothing here" />)
    expect(
      screen.getByRole("heading", { level, name: "Nothing here" })
    ).toBeInTheDocument()
  })
})

describe("TableCell's wrap", () => {
  function cell(wrap?: boolean) {
    render(
      <Table>
        <TableBody>
          <TableRow>
            <TableCell wrap={wrap}>2001:db8:85a3::8a2e:370:7334</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    )
    return screen.getByRole("cell")
  }

  it("holds one line by default", () => {
    const td = cell()
    expect(td).toHaveClass("whitespace-nowrap")
    expect(td).not.toHaveAttribute("data-wrap")
  })

  it("lets the text wrap, long words included, when the caller asks", () => {
    const td = cell(true)
    expect(td).not.toHaveClass("whitespace-nowrap")
    expect(td).toHaveClass("whitespace-normal", "wrap-break-word")
    expect(td).toHaveAttribute("data-wrap", "true")
  })
})

describe("PasswordInput", () => {
  function field(props: { disabled?: boolean } = {}) {
    render(
      <>
        <Label htmlFor="password">Password</Label>
        <PasswordInput
          id="password"
          aria-describedby="rule"
          defaultValue="correct horse"
          {...props}
        />
        <p id="rule">At least 8 characters.</p>
      </>
    )
    return {
      input: screen.getByLabelText("Password"),
      toggle: screen.getByRole("button", { name: "Show password" }),
    }
  }

  it("is the labelled, described input, hidden until asked", () => {
    const { input, toggle } = field()

    expect(input).toHaveAttribute("type", "password")
    expect(input).toHaveAccessibleDescription("At least 8 characters.")
    expect(toggle).toHaveAttribute("aria-pressed", "false")
    expect(toggle).toHaveAttribute("type", "button")
  })

  it("shows the typed text and hides it again, keeping one name", () => {
    const { input, toggle } = field()

    fireEvent.click(toggle)
    expect(input).toHaveAttribute("type", "text")
    expect(toggle).toHaveAttribute("aria-pressed", "true")
    expect(toggle).toHaveAccessibleName("Show password")

    fireEvent.click(toggle)
    expect(input).toHaveAttribute("type", "password")
    expect(toggle).toHaveAttribute("aria-pressed", "false")
  })

  it("is disabled with its input", () => {
    const { input, toggle } = field({ disabled: true })

    expect(input).toBeDisabled()
    expect(toggle).toBeDisabled()
  })

  it("names the input it controls, and takes its field's name where a form has two", () => {
    render(
      <>
        <Label htmlFor="current">Current password</Label>
        <PasswordInput id="current" toggleLabel="Show current password" />
        <Label htmlFor="next">New password</Label>
        <PasswordInput id="next" toggleLabel="Show new password" />
      </>
    )

    expect(
      screen.getByRole("button", { name: "Show current password" })
    ).toHaveAttribute("aria-controls", "current")
    expect(
      screen.getByRole("button", { name: "Show new password" })
    ).toHaveAttribute("aria-controls", "next")
  })
})

describe("buttonVariants with a className", () => {
  it("lets the className win over the size it overrides, for a link drawn as a button", () => {
    const classes = buttonVariants({
      variant: "link",
      size: "sm",
      className: "h-auto px-0",
    }).split(" ")

    expect(classes.filter((name) => /^px-/.test(name))).toEqual(["px-0"])
    expect(classes.filter((name) => /^h-/.test(name))).toEqual(["h-auto"])
  })
})
