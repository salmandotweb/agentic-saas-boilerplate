import { DrizzleQueryError } from "drizzle-orm/errors"
import { pinoHttp } from "pino-http"

import { loggerConfig } from "./logger.config.js"
import { requestLogOptions } from "./request-log.js"

/**
 * Production's logger options over a captured stream: every name in
 * `redactNames` is censored at the root of a line and one level down, and an
 * error's line keeps neither a failed query's values nor a sensitive
 * property (architecture 07 § Logging and redaction). The whole pipeline —
 * requests, jobs and the error filter — is `test/log-redaction.e2e-spec.ts`.
 */

function capture() {
  const lines: string[] = []
  const { logger } = pinoHttp(requestLogOptions("api", "production", false), {
    write: (line: string) => void lines.push(line),
  })
  return { lines, logger }
}

describe("requestLogOptions", () => {
  it("censors each sensitive name at the root and one level down", () => {
    const { lines, logger } = capture()
    const planted = loggerConfig.redactNames.map(
      (name) => [name, `planted-${name}-value`] as const
    )
    const fields = Object.fromEntries(planted)

    logger.info({ ...fields, nested: fields }, "probe")

    expect(lines).toHaveLength(1)
    for (const [, value] of planted) expect(lines[0]).not.toContain(value)
    const line = JSON.parse(lines[0]!) as Record<string, unknown>
    expect(line.prompt).toBe(loggerConfig.redactCensor)
    expect((line.nested as Record<string, unknown>).payload).toBe(
      loggerConfig.redactCensor
    )
  })

  it("writes an error without the values its failed query carried", () => {
    const { lines, logger } = capture()
    const failure = new DrizzleQueryError(
      'insert into "audit_events" ("payload") values ($1)',
      ['{"prompt":"planted-audit-payload"}']
    )

    logger.error({ err: failure }, "request failed")

    expect(lines[0]).toContain('insert into \\"audit_events\\"')
    expect(lines[0]).not.toContain("planted-audit-payload")
  })

  it("writes production's lines at info and above", () => {
    const { lines, logger } = capture()

    logger.debug({ project_id: "0199" }, "project read")
    logger.info({ project_id: "0199" }, "project archived")

    expect(lines).toHaveLength(1)
  })
})
