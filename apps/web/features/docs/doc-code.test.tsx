import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { env } from "@/lib/env"

import { ApiAddress, CurlExample } from "./doc-code"

/**
 * A guide prints this deployment's API address, not a placeholder the
 * reader has to work out.
 */
describe("the docs' API address", () => {
  it("is the public origin and the prefix both apps share", () => {
    render(<ApiAddress />)
    expect(
      screen.getByText(`${env.NEXT_PUBLIC_API_URL}/api/v1`)
    ).toBeInTheDocument()
  })

  it("is in the curl example, with the token left to the reader", () => {
    const { container } = render(
      <CurlExample path="/workspaces/{workspaceId}/projects" />
    )
    expect(container.querySelector("pre")?.textContent).toBe(
      `curl "${env.NEXT_PUBLIC_API_URL}/api/v1/workspaces/{workspaceId}/projects" \\\n` +
        `  -H "Authorization: Bearer $TOKEN"\n`
    )
  })

  it("stands in the API guide for the address the reader once had to find", async () => {
    const guide = await readFile(
      join(
        dirname(fileURLToPath(import.meta.url)),
        "../../content/docs/using-the-api.mdx"
      ),
      "utf8"
    )
    expect(guide).toContain("<ApiAddress />")
    expect(guide).toContain(
      '<CurlExample path="/workspaces/{workspaceId}/projects" />'
    )
    expect(guide).not.toContain("$API_URL")
    expect(guide).not.toContain("localhost")
  })
})
