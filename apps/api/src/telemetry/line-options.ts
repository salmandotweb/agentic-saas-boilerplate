import type { Level } from "pino"

import { serializeError } from "./error-serializer.js"
import { loggerConfig } from "./logger.config.js"
import type { ServiceName } from "./service.js"

/**
 * What every log line shares, whoever writes it — a request, a job, or a
 * script that runs before Nest boots: the service, `ts`, the level by name,
 * the redaction list and the `err` serializer (architecture 07 § Logging and
 * redaction). `requestLogOptions` adds the access log to it; a script hands
 * it to `pino()` directly, so it never needs `console` (scope 10,
 * Observability).
 */
export function lineOptions(service: ServiceName, level: Level | "silent") {
  return {
    level,
    base: { service },
    timestamp: () => `,"ts":"${new Date().toISOString()}"`,
    formatters: { level: (label: string) => ({ level: label }) },
    redact: {
      paths: [...loggerConfig.redactPaths],
      censor: loggerConfig.redactCensor,
    },
    // `pino-http` runs pino's own serializer first and hands us its result.
    serializers: { err: serializeError },
  }
}
