import {
  addressDomain,
  isReservedDomain,
  MAIL_IDENTITY_FILES,
  mailIdentityProblem,
} from "./sender.js"

describe("addressDomain", () => {
  it.each([
    ["Acme <no-reply@acme.test>", "acme.test"],
    ["no-reply@Mail.Example.COM", "mail.example.com"],
    ['"Team, Acme" <team@acme.io> ', "acme.io"],
    ["odd@local@acme.io", "acme.io"],
    ["trailing@acme.io.", "acme.io"],
  ])("reads the domain of %j", (address, domain) => {
    expect(addressDomain(address)).toBe(domain)
  })

  it.each([
    "",
    "Acme",
    "@acme.io",
    "Acme <>",
    "a@",
    "a@acme .io",
    "a@-acme.io",
  ])("finds none in %j", (address) => {
    expect(addressDomain(address)).toBeNull()
  })
})

describe("isReservedDomain", () => {
  it.each([
    "acme.test",
    "mail.acme.example",
    "acme.invalid",
    "acme.localhost",
    "localhost",
    "example.com",
    "mail.example.org",
    "example.net",
  ])("refuses %s", (domain) => {
    expect(isReservedDomain(domain)).toBe(true)
  })

  it.each([
    "acme.io",
    "test.acme.io",
    "example.io",
    "myexample.com",
    "contest",
  ])("accepts %s", (domain) => {
    expect(isReservedDomain(domain)).toBe(false)
  })
})

describe("mailIdentityProblem", () => {
  const real = {
    fromAddress: "Acme <no-reply@mail.acme.io>",
    supportEmail: "support@acme.io",
  }

  it("has nothing to say about two addresses on a real domain", () => {
    expect(mailIdentityProblem(real)).toBeNull()
  })

  it.each([
    ["the sender", { ...real, fromAddress: "Acme <no-reply@acme.test>" }],
    ["the support address", { ...real, supportEmail: "support@acme.test" }],
    ["an address with no domain", { ...real, fromAddress: "Acme" }],
    [
      "both",
      {
        fromAddress: "Acme <no-reply@acme.test>",
        supportEmail: "support@acme.test",
      },
    ],
  ])("refuses a placeholder for %s, naming both files", (_, identity) => {
    const problem = mailIdentityProblem(identity)

    expect(problem).toContain(MAIL_IDENTITY_FILES.fromAddress)
    expect(problem).toContain(MAIL_IDENTITY_FILES.supportEmail)
  })

  it("flags only the address that is at fault", () => {
    const problem = mailIdentityProblem({
      ...real,
      supportEmail: "support@acme.test",
    })

    expect(problem).toContain(
      '✖ the support address is "support@acme.test", a placeholder'
    )
    expect(problem).not.toContain("✖ the sender")
  })
})
