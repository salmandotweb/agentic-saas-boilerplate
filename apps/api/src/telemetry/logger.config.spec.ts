import { scrubUrl } from "./logger.config.js"

describe("scrubUrl", () => {
  it("redacts the invitation token in the path of both invitation token routes", () => {
    const token = "k3Jd8s0aQ1v7mZrT2pX9yB4nW6cE5fH0gL1iU8oR3tY"
    for (const url of [
      `/api/v1/invitations/${token}`,
      `/api/v1/invitations/${token}/accept`,
    ]) {
      const scrubbed = scrubUrl(url)
      expect(scrubbed).toBe("/api/v1/invitations/[redacted]")
      expect(scrubbed).not.toContain(token)
    }
  })

  it("keeps the ids of the invitation admin routes", () => {
    const url =
      "/api/v1/workspaces/5f1e0c2a-3d84-4e2b-8b17-9a0c6d5e4f31/invitations/9a1f0f4e-3c72-4c4a-9f61-7f3a2c8d4b10/resend"
    expect(scrubUrl(url)).toBe(url)
  })

  it("censors a credential in the query and keeps its shape", () => {
    expect(scrubUrl("/verify?token=secret&next=%2Fdashboard")).toBe(
      "/verify?token=[redacted]&next=%2Fdashboard"
    )
  })

  it("censors every name the shared list holds, whatever its case", () => {
    expect(
      scrubUrl(
        "/api/v1/auth/me?access_token=a1&Token=t1&PASSWORD=p1&api_key=k1&sort=name"
      )
    ).toBe(
      "/api/v1/auth/me?access_token=[redacted]&Token=[redacted]&PASSWORD=[redacted]&api_key=[redacted]&sort=name"
    )
  })

  it("scrubs a credential path nested in a query value", () => {
    const token = "k3Jd8s0aQ1v7mZrT2pX9yB4nW6cE5fH0gL1iU8oR3tY"

    const scrubbed = scrubUrl(`/api/v1/auth/me?next=%2Finvite%2F${token}`)

    expect(scrubbed).toBe("/api/v1/auth/me?next=%2Finvite%2F[redacted]")
    expect(scrubbed).not.toContain(token)
  })

  it("censors an OAuth code and state on every path, not only a callback's", () => {
    expect(scrubUrl("/api/v1/auth/github?code=c0de&State=n0nce&page=2")).toBe(
      "/api/v1/auth/github?code=[redacted]&State=[redacted]&page=2"
    )
  })

  it("leaves an ordinary path alone", () => {
    expect(scrubUrl("/api/v1/workspaces")).toBe("/api/v1/workspaces")
    expect(scrubUrl("/api/v1/workspaces?limit=20")).toBe(
      "/api/v1/workspaces?limit=20"
    )
  })
})
