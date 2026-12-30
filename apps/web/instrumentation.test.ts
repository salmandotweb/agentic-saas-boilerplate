import { afterEach, describe, expect, it, vi } from "vitest"

import { onRequestError } from "./instrumentation"

vi.mock("server-only", () => ({}))

/**
 * A server error's line, as Next.js hands it to `onRequestError`: it names
 * the request id and the scrubbed path, and holds neither the invitation
 * token of `/invite/:token` — nor one carried back in `next` — nor any
 * header the request brought (architecture 07 § Logging and redaction).
 */

const TOKEN = "k3Jd8s0aQ1v7mZrT2pX9yB4nW6cE5fH0gL1iU8oR3tY"
const COOKIE = "acme_session=planted-session-secret"

async function reported(path: string, message: string): Promise<string> {
  const err = vi.spyOn(console, "error").mockImplementation(() => undefined)
  await onRequestError(
    new Error(message),
    {
      path,
      method: "GET",
      headers: { "x-request-id": "req_web_1", cookie: COOKIE },
    },
    {
      routerKind: "App Router",
      routePath: "/invite/[token]",
      routeType: "render",
      renderSource: "react-server-components",
      revalidateReason: undefined,
    }
  )
  const [line] = err.mock.calls.at(-1) ?? []
  return String(line)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("onRequestError", () => {
  it("logs the invitation landing with its token redacted and no header", async () => {
    const line = await reported(`/invite/${TOKEN}`, "landing failed")

    expect(line).not.toContain(TOKEN)
    expect(line).not.toContain("planted-session-secret")
    expect(JSON.parse(line)).toMatchObject({
      level: "error",
      service: "web",
      request_id: "req_web_1",
      path: "/invite/[redacted]",
      msg: "server error",
    })
  })

  it("redacts the token a sign-in carries back to the landing in next", async () => {
    const line = await reported(
      `/sign-in?next=%2Finvite%2F${TOKEN}`,
      "sign-in failed"
    )

    expect(line).not.toContain(TOKEN)
    expect(JSON.parse(line)).toMatchObject({
      path: "/sign-in?next=%2Finvite%2F[redacted]",
    })
  })
})
