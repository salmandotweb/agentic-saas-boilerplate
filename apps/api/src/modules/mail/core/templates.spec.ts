import { TEMPLATE_NAMES as PACKAGE_TEMPLATE_NAMES } from "@acme/email"

import { workspacesConfig } from "../../workspaces/workspaces.config.js"
import { isTemplateName, TEMPLATE_NAMES } from "./templates.js"

/**
 * The API names mail from `@acme/email`'s registry, which holds each
 * template's props, subject and link and is tested there
 * (`packages/email/src/*.test.ts`). What is the API's own is that every mail
 * its modules send is registered, and that it reads the same registry the
 * worker renders from.
 */
describe("the template registry, as the API reads it", () => {
  it("is the one the worker renders from", () => {
    expect(TEMPLATE_NAMES).toEqual(PACKAGE_TEMPLATE_NAMES)
  })

  it("carries the verification, reset and welcome mails the auth module sends", () => {
    expect(TEMPLATE_NAMES).toContain("verify-email")
    expect(TEMPLATE_NAMES).toContain("password-reset")
    expect(TEMPLATE_NAMES).toContain("welcome")
  })

  it("carries the invitation the workspaces module sends", () => {
    expect(isTemplateName(workspacesConfig.invitationTemplate)).toBe(true)
  })
})
