import { APP_NAME, SUPPORT_EMAIL } from "@acme/shared/constants/app"
import { describe, expect, it } from "vitest"

import { render } from "./render.js"
import {
  EmailPropsError,
  TEMPLATE_NAMES,
  type TemplateName,
  type TemplatePropsMap,
} from "./templates.js"
import { BRAND, colors, foregroundOn } from "./theme.js"

const APP_URL = "https://acme.test/"

/** One valid set of props per template. */
const PROPS: TemplatePropsMap = {
  "workspace-invitation": {
    workspaceName: "Northwind",
    inviterName: "Ada Lovelace",
    role: "member",
    acceptUrl: "https://acme.test/invite/tok_abc",
    expiresAt: "2026-10-02T09:30:00.000Z",
    expiresInDays: 7,
  },
  welcome: { name: "Ada" },
  "verify-email": { name: "Ada", token: "v3rify+/=", expiresInHours: 24 },
  "password-reset": { name: "Ada", token: "r3set", expiresInHours: 1 },
}

/** Each mail's subject, written out: what the inbox shows before it is opened. */
const SUBJECTS: Record<TemplateName, string> = {
  "workspace-invitation": `Ada Lovelace invited you to Northwind on ${APP_NAME}`,
  welcome: `Welcome to ${APP_NAME}`,
  "verify-email": `Confirm your email address for ${APP_NAME}`,
  "password-reset": `Reset your ${APP_NAME} password`,
}

/**
 * The one link each mail exists to deliver: the button's in the HTML, the
 * line after its label in the text, and what the log transport shows a
 * developer in place of sending.
 */
const LINKS: Record<TemplateName, string> = {
  "workspace-invitation": "https://acme.test/invite/tok_abc",
  welcome: "https://acme.test/dashboard",
  "verify-email": "https://acme.test/verify?token=v3rify%2B%2F%3D",
  "password-reset": "https://acme.test/reset?token=r3set",
}

/** Each mail's heading, the first line of its text part. */
const HEADINGS: Record<TemplateName, string> = {
  "workspace-invitation": `Join Northwind on ${APP_NAME}`,
  welcome: `Welcome to ${APP_NAME}, Ada`,
  "verify-email": "Confirm your email address",
  "password-reset": "Reset your password",
}

const renderOne = <Name extends TemplateName>(
  template: Name,
  props: TemplatePropsMap[Name] = PROPS[template],
  appUrl = APP_URL
) => render(template, props, { appUrl })

/** How often `part` occurs in `whole`. */
const count = (whole: string, part: string) => whole.split(part).length - 1

/** A background colour as React writes it into a `style` attribute. */
const fill = (hex: string) => `background-color:${hex}`

/** A render that must fail, as the error it failed with. */
async function refusal(promise: Promise<unknown>): Promise<EmailPropsError> {
  const error = await promise.then(
    () => {
      throw new Error("expected the props to be refused")
    },
    (error: unknown) => error
  )
  expect(error).toBeInstanceOf(EmailPropsError)
  return error as EmailPropsError
}

describe("render", () => {
  it.each(TEMPLATE_NAMES)(
    "renders %s to an HTML document and a text part, each carrying its link",
    async (template) => {
      const mail = await renderOne(template)

      expect(mail.subject).toBe(SUBJECTS[template])
      expect(mail.link).toBe(LINKS[template])
      expect(mail.html).toMatch(/^<!DOCTYPE html/)
      expect(mail.html).toContain(`href="${LINKS[template]}"`)
      // The text part names the link once, after the button's label; the
      // written-out copy under the button is the HTML's alone.
      expect(count(mail.text, LINKS[template])).toBe(1)
      expect(mail.text).not.toMatch(/<[a-z!/]/i)
    }
  )

  it.each(TEMPLATE_NAMES)(
    "opens %s's text part at its heading, as written, and closes it with the footer",
    async (template) => {
      const { text } = await renderOne(template)

      expect(text.startsWith(HEADINGS[template])).toBe(true)
      // The footer is the way to ask a question, never a slogan.
      expect(
        text.endsWith(`${APP_NAME} · Questions? Write to ${SUPPORT_EMAIL}`)
      ).toBe(true)
    }
  )

  it("puts the button's label beside its link in the text part", async () => {
    const { text } = await renderOne("verify-email")

    expect(text).toContain(`Confirm email address ${LINKS["verify-email"]}`)
    expect(text).not.toContain("If the button does not work")
  })

  it("encodes a token in its link, so none of its characters can end the query early", async () => {
    const reset = await renderOne("password-reset", {
      name: "Ada",
      token: "a&b#c d",
    })

    expect(reset.link).toBe("https://acme.test/reset?token=a%26b%23c%20d")
    expect(reset.html).toContain(
      'href="https://acme.test/reset?token=a%26b%23c%20d"'
    )
    expect(reset.text).toContain("https://acme.test/reset?token=a%26b%23c%20d")
  })

  it("starts each link it builds at the web origin, however APP_URL ends", async () => {
    for (const appUrl of ["https://acme.test", "https://acme.test///"]) {
      const mail = await renderOne("welcome", PROPS.welcome, appUrl)
      expect(mail.link).toBe("https://acme.test/dashboard")
    }
  })

  it("says who invited whom, with which role, and until when", async () => {
    const { text } = await renderOne("workspace-invitation")

    expect(text).toContain(
      `Ada Lovelace invited you to join Northwind on ${APP_NAME}, with the member role.`
    )
    expect(text).toContain(
      "The invitation works for 7 days, until 2 October. If you were not expecting it"
    )
  })

  it("says how long each emailed link works, as the producer counted it", async () => {
    const verify = await renderOne("verify-email")
    expect(verify.text).toContain(
      `The link works for 24 hours. If you did not sign up for ${APP_NAME}`
    )

    const reset = await renderOne("password-reset")
    expect(reset.text).toContain(
      "The link works once, for 1 hour. If you did not ask to reset your password"
    )

    const tomorrow = await renderOne("workspace-invitation", {
      ...PROPS["workspace-invitation"],
      expiresInDays: 1,
    })
    expect(tomorrow.text).toContain("works for 1 day, until 2 October.")
  })

  it("still renders a mail an older deploy queued, without the length it never carried", async () => {
    const invitation = await renderOne("workspace-invitation", {
      workspaceName: "Northwind",
      inviterName: "Ada Lovelace",
      role: "member",
      acceptUrl: "https://acme.test/invite/tok_abc",
      expiresAt: "2026-10-02T09:30:00.000Z",
    })
    expect(invitation.text).toContain("The invitation works until 2 October.")

    const verify = await renderOne("verify-email", { name: "Ada", token: "t" })
    expect(verify.text).not.toContain("The link works")
    expect(verify.text).toContain(`If you did not sign up for ${APP_NAME}`)

    const reset = await renderOne("password-reset", { name: "Ada", token: "t" })
    expect(reset.text).toContain(
      "The link works once. If you did not ask to reset your password"
    )
  })

  it("refuses a length that is not a whole number of days or hours", async () => {
    for (const expiresInHours of [0, -1, 1.5, "24"]) {
      const error = await refusal(
        renderOne("verify-email", {
          name: "Ada",
          token: "t",
          expiresInHours,
        } as never)
      )
      expect(error.fields, String(expiresInHours)).toEqual(["expiresInHours"])
    }
  })

  it("names the inviter and the workspace in an invitation's subject, on one line", async () => {
    const standIns = await renderOne("workspace-invitation", {
      ...PROPS["workspace-invitation"],
      workspaceName: "their workspace",
      inviterName: "A teammate",
    })
    expect(standIns.subject).toBe(
      `A teammate invited you to their workspace on ${APP_NAME}`
    )

    const broken = await renderOne("workspace-invitation", {
      ...PROPS["workspace-invitation"],
      inviterName: "Ada\r\nBcc: someone@example.com",
    })
    expect(broken.subject).toBe(
      `Ada Bcc: someone@example.com invited you to Northwind on ${APP_NAME}`
    )
    expect(broken.subject).not.toMatch(/[\r\n]/)
  })

  it("links the footer's support address in the HTML", async () => {
    for (const template of TEMPLATE_NAMES) {
      const { html } = await renderOne(template)
      expect(html, template).toContain(`href="mailto:${SUPPORT_EMAIL}"`)
    }
  })

  it("reads with the stand-ins the workspaces module sends for a missing name", async () => {
    const { text } = await renderOne("workspace-invitation", {
      ...PROPS["workspace-invitation"],
      workspaceName: "their workspace",
      inviterName: "A teammate",
    })

    expect(text).toContain(`Join their workspace on ${APP_NAME}`)
    expect(text).toContain(
      `A teammate invited you to join their workspace on ${APP_NAME}`
    )
  })

  it("writes what a user typed as text, never as markup", async () => {
    const name = '<img src=x onerror="alert(1)">'
    const { html, text } = await renderOne("welcome", { name })

    expect(html).not.toContain("<img")
    expect(html).toContain("&lt;img src=x")
    expect(text).toContain(`Welcome to ${APP_NAME}, ${name}`)
  })

  it("fills the one button with the brand, and the rest with the neutrals", async () => {
    for (const template of TEMPLATE_NAMES) {
      const { html } = await renderOne(template)
      const fills = html.match(/background-color:#[0-9a-f]{6}/g) ?? []

      expect(new Set(fills), template).toEqual(
        new Set([colors.canvas, colors.surface, BRAND].map(fill))
      )
      expect(count(html, fill(BRAND)), template).toBe(1)
      expect(html).toContain(
        `${fill(BRAND)};border-radius:2px;color:${foregroundOn(BRAND)}`
      )
    }
  })

  it("refuses props that do not fit, naming the fields and never a value", async () => {
    const error = await refusal(
      render("verify-email", { name: "Ada", secret: "s3cret-value" } as never, {
        appUrl: APP_URL,
      })
    )

    expect(error.template).toBe("verify-email")
    expect(error.fields).toEqual(["token"])
    expect(error.message).toContain("token")
    expect(error.message).not.toContain("s3cret-value")
  })

  it("refuses a prop of the wrong type", async () => {
    const error = await refusal(
      render("welcome", { name: 42 } as never, { appUrl: APP_URL })
    )

    expect(error.fields).toEqual(["name"])
  })

  it("names a malformed prop by its field alone, never by what it held", async () => {
    const error = await refusal(
      renderOne("workspace-invitation", {
        ...PROPS["workspace-invitation"],
        expiresAt: "s3cret-not-a-date",
      })
    )

    expect(error.fields).toEqual(["expiresAt"])
    expect(error.message).not.toContain("s3cret")
  })

  it("refuses an invitation link that is not a web address", async () => {
    const error = await refusal(
      renderOne("workspace-invitation", {
        ...PROPS["workspace-invitation"],
        acceptUrl: "javascript:alert(1)",
      })
    )

    expect(error.fields).toEqual(["acceptUrl"])
    expect(error.message).not.toContain("alert")
  })

  it("refuses props that are not an object at all", async () => {
    const error = await refusal(
      render("welcome", null as never, { appUrl: APP_URL })
    )

    expect(error.fields).toEqual(["props"])
  })
})
