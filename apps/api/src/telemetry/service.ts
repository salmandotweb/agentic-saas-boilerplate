/** Which process wrote a log line. Production runs `api` and `worker` apart. */
export type ServiceName = "api" | "worker" | "dev"

let current: ServiceName = "api"

/**
 * Names the process before Nest boots. `pino-http` keeps one root logger per
 * process, and `dev.ts` starts the API and the worker inside a single one, so
 * the name cannot come from whichever module happens to be constructed first:
 * both entrypoints report `dev` there, and only separate processes report
 * `api` and `worker`.
 */
export function setServiceName(name: ServiceName): void {
  current = name
}

export function serviceName(): ServiceName {
  return current
}
