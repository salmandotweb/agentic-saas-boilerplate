import { validateEnv } from "../../config/env.js"

const base = {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://localhost/acme",
}

const storage = {
  STORAGE_ENDPOINT: "https://storage.example.com",
  STORAGE_REGION: "auto",
  STORAGE_BUCKET: "files",
  STORAGE_ACCESS_KEY_ID: "access-key",
  STORAGE_SECRET_ACCESS_KEY: "secret-key",
}

describe("file storage environment", () => {
  it("is optional: with none set, storage is unconfigured", () => {
    const config = validateEnv(base)

    for (const key of Object.keys(storage) as (keyof typeof storage)[]) {
      expect(config[key]).toBeUndefined()
    }
  })

  it("takes all five together", () => {
    expect(validateEnv({ ...base, ...storage })).toMatchObject(storage)
  })

  it("counts a blank as unset, so five blanks leave it unconfigured", () => {
    const blanks = Object.fromEntries(
      Object.keys(storage).map((key) => [key, ""])
    )

    expect(validateEnv({ ...base, ...blanks }).STORAGE_ENDPOINT).toBeUndefined()
  })

  it.each(Object.keys(storage))("refuses the other four without %s", (key) => {
    expect(() =>
      validateEnv({ ...base, ...storage, [key]: undefined })
    ).toThrow(/STORAGE_/)
  })

  it("refuses an endpoint that is not https, and one that is not a URL", () => {
    for (const endpoint of ["http://storage.example.com", "storage"]) {
      expect(() =>
        validateEnv({ ...base, ...storage, STORAGE_ENDPOINT: endpoint })
      ).toThrow(/STORAGE_ENDPOINT/)
    }
  })
})
