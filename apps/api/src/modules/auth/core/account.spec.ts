import { newUuid } from "@acme/shared/types/ids"

import { ownsWorkspacesDetail, tombstoneEmail } from "./account.js"

describe("tombstoneEmail", () => {
  it("is unique per account and can never be delivered", () => {
    const first = newUuid()
    const second = newUuid()
    expect(tombstoneEmail(first)).toBe(`deleted-${first}@deleted.invalid`)
    expect(tombstoneEmail(first)).not.toBe(tombstoneEmail(second))
    expect(tombstoneEmail(first).endsWith(".invalid")).toBe(true)
  })

  it("is the same whatever case the id arrives in", () => {
    const id = newUuid()
    expect(tombstoneEmail(id.toUpperCase())).toBe(tombstoneEmail(id))
  })
})

describe("ownsWorkspacesDetail", () => {
  it("names the one Workspace in the way", () => {
    expect(ownsWorkspacesDetail([{ name: "Ada's workspace" }])).toBe(
      "You own Ada's workspace. Transfer it to another member or delete it before you delete your account."
    )
  })

  it("names every one when there are several", () => {
    expect(
      ownsWorkspacesDetail([
        { name: "Ada's workspace" },
        { name: "Acme" },
        { name: "Engines" },
      ])
    ).toBe(
      "You own Ada's workspace, Acme and Engines. Transfer each of them to another member or delete each of them before you delete your account."
    )
  })
})
