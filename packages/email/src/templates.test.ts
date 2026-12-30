import { APP_NAME } from "@acme/shared/constants/app"
import { describe, expect, it } from "vitest"

import {
  isTemplateName,
  parseProps,
  subjectFor,
  TEMPLATE_NAMES,
  type TemplatePropsMap,
} from "./templates.js"

/** One valid set of props per template: a subject is written from them. */
const PROPS: TemplatePropsMap = {
  "workspace-invitation": {
    workspaceName: "Northwind",
    inviterName: "Ada Lovelace",
    role: "member",
    acceptUrl: "https://acme.test/invite/tok_abc",
    expiresAt: "2026-10-02T09:30:00.000Z",
  },
  welcome: { name: "Ada" },
  "verify-email": { name: "Ada", token: "t" },
  "password-reset": { name: "Ada", token: "t" },
}

const subjectOf = (name: (typeof TEMPLATE_NAMES)[number]) =>
  subjectFor(name, parseProps(name, PROPS[name]))

describe("the template registry", () => {
  it("lists the four mails the API sends", () => {
    expect([...TEMPLATE_NAMES].sort()).toEqual([
      "password-reset",
      "verify-email",
      "welcome",
      "workspace-invitation",
    ])
  })

  it("names the product in every subject, so the inbox says who wrote", () => {
    // No article before the name either: `pnpm init:project` replaces it.
    const product = APP_NAME.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    for (const name of TEMPLATE_NAMES) {
      expect(subjectOf(name), name).toContain(APP_NAME)
      expect(subjectOf(name), name).not.toMatch(
        new RegExp(`\\ban? ${product}`, "i")
      )
    }
  })

  it("recognises exactly the registered names", () => {
    for (const name of TEMPLATE_NAMES) {
      expect(isTemplateName(name), name).toBe(true)
    }
    for (const other of ["", "welcome-user", "toString", 42, null, undefined]) {
      expect(isTemplateName(other), String(other)).toBe(false)
    }
  })
})
