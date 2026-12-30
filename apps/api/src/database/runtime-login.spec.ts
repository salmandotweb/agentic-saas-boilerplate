import { parseDatabaseUrl, runtimeLoginPassword } from "./runtime-login.js"

const owner = "postgresql://acme:owner-secret@db.internal:5432/acme"
const runtime = (password: string) =>
  `postgresql://acme_runtime:${password}@db.internal:5432/acme`

/** Everything a thrown error would put in a log: message, stack, properties. */
function everythingIn(error: unknown): string {
  const seen = error as Error & Record<string, unknown>
  return [
    seen.message,
    seen.stack,
    JSON.stringify(seen, Object.getOwnPropertyNames(seen)),
    String(seen.cause),
  ].join("\n")
}

function refusalOf(run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  throw new Error("expected a refusal")
}

describe("parseDatabaseUrl", () => {
  it("reads a URL it can parse", () => {
    expect(parseDatabaseUrl("DATABASE_URL", owner).hostname).toBe("db.internal")
  })

  it.each(["hunter2#tail", "hunter2?tail", "hunter2/tail"])(
    "refuses the password %j without repeating the URL or any of it",
    (password) => {
      const error = refusalOf(() =>
        parseDatabaseUrl("DATABASE_URL", runtime(password))
      )

      expect(error).toBeInstanceOf(Error)
      const text = everythingIn(error)
      expect(text).not.toContain("hunter2")
      expect(text).not.toContain("db.internal")
      expect(error).not.toHaveProperty("input")
      expect(error).not.toHaveProperty("cause")
    }
  )

  it("names the variable, the cause and a way to generate a safe password", () => {
    const error = refusalOf(() =>
      parseDatabaseUrl("DATABASE_MIGRATION_URL", "postgresql://a:b#c@h/d")
    ) as Error

    expect(error.message).toContain("DATABASE_MIGRATION_URL is not a URL")
    expect(error.message).toContain("letters and digits only")
    expect(error.message).toContain("openssl rand -hex 32")
  })
})

describe("runtimeLoginPassword", () => {
  it("returns the runtime role's password, percent-decoded", () => {
    expect(runtimeLoginPassword(runtime("0f3c9a"), owner)).toBe("0f3c9a")
    expect(runtimeLoginPassword(runtime("p%40ss%3Aword"), owner)).toBe(
      "p@ss:word"
    )
  })

  it.each([
    [undefined, owner],
    [runtime("0f3c9a"), undefined],
    ["", owner],
  ])("requires both URLs", (runtimeUrl, ownerUrl) => {
    expect(() => runtimeLoginPassword(runtimeUrl, ownerUrl)).toThrow(
      "DATABASE_URL and DATABASE_MIGRATION_URL are required"
    )
  })

  it("refuses an unparseable runtime URL without leaking its password", () => {
    const error = refusalOf(() =>
      runtimeLoginPassword(runtime("hunter2#tail"), owner)
    )

    expect((error as Error).message).toContain("DATABASE_URL is not a URL")
    expect(everythingIn(error)).not.toContain("hunter2")
  })

  it("refuses an unparseable owner URL without leaking its password", () => {
    const error = refusalOf(() =>
      runtimeLoginPassword(
        runtime("0f3c9a"),
        "postgresql://acme:owner#secret@db.internal:5432/acme"
      )
    )

    expect((error as Error).message).toContain(
      "DATABASE_MIGRATION_URL is not a URL"
    )
    expect(everythingIn(error)).not.toContain("secret")
  })

  it("refuses a stray percent sign the same way", () => {
    const error = refusalOf(() =>
      runtimeLoginPassword(runtime("hunter2%zz"), owner)
    )

    expect((error as Error).message).toContain("DATABASE_URL is not a URL")
    expect(everythingIn(error)).not.toContain("hunter2")
  })

  it.each([
    "postgresql://acme_runtime:0f3c9a@other.internal:5432/acme",
    "postgresql://acme_runtime:0f3c9a@db.internal:5433/acme",
    "postgresql://acme_runtime:0f3c9a@db.internal:5432/other",
  ])("refuses a runtime URL for another database: %s", (runtimeUrl) => {
    expect(() => runtimeLoginPassword(runtimeUrl, owner)).toThrow(
      "Runtime and migration URLs must name the same database"
    )
  })

  it.each([
    "postgresql://acme:0f3c9a@db.internal:5432/acme",
    "postgresql://acme_runtime@db.internal:5432/acme",
    runtime("replace-with-runtime-password"),
  ])("refuses a login that is not the runtime role's own: %s", (runtimeUrl) => {
    expect(() => runtimeLoginPassword(runtimeUrl, owner)).toThrow(
      "DATABASE_URL must use acme_runtime with its own password"
    )
  })
})
