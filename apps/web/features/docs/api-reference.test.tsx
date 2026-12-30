import { API_BASE_PATH, SESSION_COOKIE_NAME } from "@acme/shared/constants/app"
import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import openApiDocument from "../../../api/openapi.json"
import { isRealPage } from "@/features/marketing/links"

import { ApiReference } from "./api-reference"

type BodySchema = {
  properties?: Record<string, { enum?: unknown[] }>
  required?: string[]
}
type Operation = {
  security?: Record<string, string[]>[]
  parameters?: { name: string }[]
  requestBody?: { content?: Record<string, { schema?: BodySchema }> }
  responses: Record<string, unknown>
}

/**
 * Every operation in the committed document, whatever it grows to: each
 * case below walks all of them, so a new endpoint is covered by adding it
 * to the API, never by editing a list here.
 */
const operations = Object.entries(openApiDocument.paths).flatMap(
  ([path, methods]) =>
    Object.entries(methods)
      .filter(([, operation]) => "responses" in operation)
      .map(([method, operation]) => ({
        id: `${method.toUpperCase()} ${path}`,
        operation: operation as Operation,
      }))
)

function operationNode(container: HTMLElement, id: string): HTMLElement {
  const node = container.querySelector<HTMLElement>(
    `[data-api-operation="${id}"]`
  )
  expect(node, id).not.toBeNull()
  return node!
}

describe("public API reference", () => {
  it("publishes every endpoint in the document and resolves every schema link locally", () => {
    const { container } = render(<ApiReference />)
    const rendered = [
      ...container.querySelectorAll("[data-api-operation]"),
    ].map((node) => node.getAttribute("data-api-operation"))
    expect(rendered.sort()).toEqual(operations.map(({ id }) => id).sort())
    for (const name of Object.keys(openApiDocument.components.schemas)) {
      expect(
        container.querySelector(`[id="schema-${name}"]`)
      ).toBeInTheDocument()
    }
    const links = [
      ...container.querySelectorAll<HTMLAnchorElement>('a[href^="#schema-"]'),
    ]
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) {
      expect(
        container.querySelector(`[id="${link.hash.slice(1)}"]`)
      ).toBeInTheDocument()
    }
  })

  it("names the base path and both ways to authenticate", () => {
    const { container } = render(<ApiReference />)
    expect(container).toHaveTextContent(API_BASE_PATH)
    expect(container).toHaveTextContent(
      `cookie: ${SESSION_COOKIE_NAME} (cookie)`
    )
    expect(container).toHaveTextContent(
      "serviceToken: Authorization: Bearer <token>"
    )
    const guide = screen.getByRole("link", {
      name: "Use the API with a service token",
    })
    expect(isRealPage(guide.getAttribute("href")!)).toBe(true)
  })

  it("shows every endpoint's authentication, parameters and responses without opening raw JSON", () => {
    const { container } = render(<ApiReference />)
    for (const { id, operation } of operations) {
      const node = operationNode(container, id)
      const codes = [...node.querySelectorAll("code")].map(
        (code) => code.textContent
      )
      const authentication = [...node.querySelectorAll("p")].find(
        (line) =>
          line.textContent?.startsWith("Authentication: ") ||
          line.textContent === "No session required."
      )
      expect(authentication, id).toBeDefined()
      if (operation.security?.length) {
        for (const requirement of operation.security)
          for (const scheme of Object.keys(requirement))
            expect(authentication, id).toHaveTextContent(scheme)
      } else {
        expect(authentication, id).toHaveTextContent("No session required.")
      }
      for (const parameter of operation.parameters ?? [])
        expect(codes, `${id} ${parameter.name}`).toContain(parameter.name)
      for (const status of Object.keys(operation.responses))
        expect(codes, `${id} ${status}`).toContain(status)
    }
  })

  it("marks every request body field required or optional, with its allowed values", () => {
    const { container } = render(<ApiReference />)
    let fields = 0
    for (const { id, operation } of operations) {
      const schema =
        operation.requestBody?.content?.["application/json"]?.schema
      if (!schema?.properties) continue
      const body = [
        ...operationNode(container, id).querySelectorAll("section"),
      ].find(
        (section) => section.querySelector("h3")?.textContent === "Request body"
      )
      expect(body, id).toBeDefined()
      for (const [name, property] of Object.entries(schema.properties)) {
        const term = [...body!.querySelectorAll("dt")].find(
          (dt) => dt.querySelector("code")?.textContent === name
        )
        expect(term, `${id} ${name}`).toBeDefined()
        expect(term).toHaveTextContent(
          schema.required?.includes(name) ? "Required" : "Optional"
        )
        if (property.enum) {
          expect(body).toHaveTextContent(
            property.enum.map((value) => JSON.stringify(value)).join(" · ")
          )
        }
        fields += 1
      }
    }
    expect(fields).toBeGreaterThan(0)
  })
})
