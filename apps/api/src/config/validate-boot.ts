import { SUPPORT_EMAIL } from "@acme/shared/constants/app"

import {
  MAIL_IDENTITY_FILES,
  type MailIdentity,
  mailIdentityProblem,
} from "../modules/mail/core/sender.js"
import { mailConfig } from "../modules/mail/mail.config.js"

import { type Env, validateEnv } from "./env.js"

/** The two addresses this build would send account mail under. */
export const builtMailIdentity: MailIdentity = {
  fromAddress: mailConfig.fromAddress,
  supportEmail: SUPPORT_EMAIL,
}

/** Hosts that name the machine the process runs on, as `URL` spells them. */
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"]

/**
 * Whether `APP_URL` is on this machine. A production build whose public
 * origin is loopback is a rehearsal — a container started locally, or by CI
 * to prove the images boot: nobody outside can reach it, so it has no
 * customers to mail. Read from what the deployment already says, so there is
 * no switch to leave on by accident.
 */
export function isLoopbackOrigin(appUrl: unknown): boolean {
  if (typeof appUrl !== "string") return false
  try {
    return LOOPBACK_HOSTS.includes(new URL(appUrl).hostname.toLowerCase())
  } catch {
    return false
  }
}

/**
 * What `ConfigModule` holds a boot to: the environment (`validateEnv`), and
 * in production the one thing a deployment needs that is not in it — a sender
 * and a support address on a domain that exists. Both ship as placeholders on
 * a reserved name, and a public deployment that started on them would queue
 * verification mail nobody ever receives. A rehearsal on the machine itself
 * boots on them and says so (`placeholderMailNotice`).
 *
 * Every problem is reported in one refusal, so a first deploy is corrected
 * once rather than one failed boot at a time. `identity` is a parameter for
 * the spec; a boot reads the build's own.
 */
export function validateBoot(
  config: Record<string, unknown>,
  identity: MailIdentity = builtMailIdentity
): Env {
  const problems: string[] = []
  let env: Env | undefined
  try {
    env = validateEnv(config)
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error))
  }
  const production = (env?.NODE_ENV ?? config.NODE_ENV) === "production"
  if (production && !isLoopbackOrigin(env?.APP_URL ?? config.APP_URL)) {
    const problem = mailIdentityProblem(identity)
    if (problem) problems.push(problem)
  }
  if (!env || problems.length > 0) throw new Error(problems.join("\n\n"))
  return env
}

/** One log line: its fields, then what happened. */
export interface BootNotice {
  fields: Record<string, unknown>
  message: string
}

/**
 * What a production rehearsal on loopback says once at boot when it is
 * running on the placeholder addresses `validateBoot` let through: the same
 * build pointed at a public `APP_URL` will refuse to start. `null` everywhere
 * else — outside production the placeholders are simply how a checkout runs.
 */
export function placeholderMailNotice(
  env: Pick<Env, "NODE_ENV" | "APP_URL">,
  identity: MailIdentity = builtMailIdentity
): BootNotice | null {
  if (env.NODE_ENV !== "production" || !isLoopbackOrigin(env.APP_URL)) {
    return null
  }
  if (mailIdentityProblem(identity) === null) return null
  return {
    fields: {
      from_address: identity.fromAddress,
      support_email: identity.supportEmail,
      set_in: [
        MAIL_IDENTITY_FILES.fromAddress,
        MAIL_IDENTITY_FILES.supportEmail,
      ],
    },
    message:
      "Account mail has a placeholder sender or support address; allowed because APP_URL is this machine. Set fromAddress and SUPPORT_EMAIL to a domain you have verified before real customers: a public APP_URL refuses to start on a placeholder",
  }
}
