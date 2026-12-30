import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import DesignSystemPage from "./page"

/**
 * Scope 10's and 16's done-when: `/design-system` returns `notFound()` in
 * production, and renders the gallery everywhere else.
 */

const runtime = vi.hoisted(() => ({
  NODE_ENV: "development" as "development" | "test" | "production",
}))

vi.mock("@/lib/env", () => ({ env: runtime }))
vi.mock("./showcase", () => ({ Showcase: () => <p>The gallery</p> }))

beforeEach(() => {
  runtime.NODE_ENV = "development"
})

function thrownBy(render: () => unknown): unknown {
  try {
    render()
  } catch (error) {
    return error
  }
  return null
}

describe("/design-system", () => {
  it("is a 404 in production", () => {
    runtime.NODE_ENV = "production"

    const thrown = thrownBy(() => DesignSystemPage())

    expect(thrown).toMatchObject({
      digest: expect.stringContaining("404"),
    })
  })

  it.each(["development", "test"] as const)(
    "renders the gallery in %s",
    (mode) => {
      runtime.NODE_ENV = mode

      render(DesignSystemPage())

      expect(screen.getByText("The gallery")).toBeInTheDocument()
    }
  )
})
