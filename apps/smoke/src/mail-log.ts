import { readFile } from "node:fs/promises"
import { setTimeout as sleep } from "node:timers/promises"
import { stripVTControlCharacters } from "node:util"

/**
 * The link of a mail the worker logged instead of sending.
 *
 * With `RESEND_API_KEY` unset the worker's `LogTransport` writes one line per
 * mail, and in development that line carries the mail's link
 * (`apps/api/src/modules/mail/mail.transport.ts`): the same line a developer
 * follows to verify a local sign-up. The address on it is masked to its first
 * letter and its domain, so a run finds its own mail by signing up under a
 * domain no other run uses. Nothing is added to the API for this.
 */
export function mailLink(
  log: string,
  mail: { template: string; domain: string }
): string | undefined {
  for (const line of stripVTControlCharacters(log).split("\n")) {
    if (!line.includes("mail logged, not sent")) continue
    if (!line.includes(`"template":"${mail.template}"`)) continue
    if (!line.includes(`@${mail.domain}"`)) continue
    const link = /"link":\s*"([^"]+)"/.exec(line)
    if (link?.[1]) return link[1]
  }
  return undefined
}

/** Waits for the worker to take the mail's job off the queue and log it. */
export async function waitForMailLink(
  logFile: string,
  mail: { template: string; domain: string },
  timeoutMs = 15_000
): Promise<string> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const link = mailLink(await readFile(logFile, "utf8"), mail)
    if (link) return link
    if (Date.now() > deadline) {
      throw new Error(
        `The worker logged no "${mail.template}" mail for @${mail.domain} within ${timeoutMs} ms (${logFile}).`
      )
    }
    await sleep(100)
  }
}
