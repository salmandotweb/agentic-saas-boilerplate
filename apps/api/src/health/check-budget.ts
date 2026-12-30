import { healthConfig } from "./health.config.js"

/** A check that outlived `healthConfig.checkTimeoutMs`. */
export class CheckTimedOut extends Error {
  constructor() {
    super(`No answer within ${healthConfig.checkTimeoutMs} ms.`)
    this.name = "CheckTimedOut"
  }
}

/**
 * `work`, or a `CheckTimedOut` rejection once `healthConfig.checkTimeoutMs`
 * has passed, whichever comes first. The work itself is not cancelled: a
 * query on a connection that never answers ends with the pool's own timeout,
 * or never; the probe has answered by then either way.
 */
export async function withinCheckBudget<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const budget = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new CheckTimedOut()),
      healthConfig.checkTimeoutMs
    )
  })
  try {
    return await Promise.race([work, budget])
  } finally {
    clearTimeout(timer)
  }
}
