import { afterEach, describe, expect, it, vi } from "vitest"

import { errorFields, log } from "./logger"

vi.mock("server-only", () => ({}))

/**
 * The web's server log writes the API's line shape and keeps the same names
 * out of it, at any depth (scope 10, "Logging, request correlation,
 * health endpoints"; architecture 07 § Logging and redaction). Read from what
 * reaches the console, which is the container's stdout and stderr.
 */

const PLANTED = {
  cookie: "planted-cookie",
  token: "planted-token",
  prompt: "planted prompt: draft the launch plan",
  payload: "planted-payload",
  password: "planted password",
  authorization: "Bearer planted-bearer",
  "set-cookie": "acme_session=planted-session",
}

function captured(): { lines: () => string[] } {
  const out = vi.spyOn(console, "log").mockImplementation(() => undefined)
  const err = vi.spyOn(console, "error").mockImplementation(() => undefined)
  return {
    lines: () =>
      [...out.mock.calls, ...err.mock.calls].map(([line]) => String(line)),
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("log", () => {
  it("censors every sensitive name, at the root and nested, in any case", () => {
    const { lines } = captured()

    log.info("probe", {
      ...PLANTED,
      request: { Cookie: PLANTED.cookie, headers: { Token: PLANTED.token } },
      steps: [{ prompt: PLANTED.prompt, Payload: PLANTED.payload }],
    })

    const [line] = lines()
    for (const value of Object.values(PLANTED)) {
      expect(line).not.toContain(value)
    }
    expect(JSON.parse(line!)).toMatchObject({
      level: "info",
      service: "web",
      msg: "probe",
      prompt: "[redacted]",
      payload: "[redacted]",
      request: { Cookie: "[redacted]", headers: { Token: "[redacted]" } },
      steps: [{ prompt: "[redacted]", Payload: "[redacted]" }],
    })
  })

  it("writes an error line with the API's request id and no sensitive name", () => {
    const { lines } = captured()
    const error = Object.assign(new Error("The API answered 500"), {
      name: "ApiError",
      status: 500,
      code: "internal",
      requestId: "req_web_probe",
    })

    log.error("server error", { ...errorFields(error), token: PLANTED.token })

    const [line] = lines()
    expect(line).not.toContain(PLANTED.token)
    expect(JSON.parse(line!)).toMatchObject({
      level: "error",
      err: { type: "ApiError", message: "The API answered 500" },
      api: { status: 500, code: "internal", request_id: "req_web_probe" },
      token: "[redacted]",
    })
  })
})
