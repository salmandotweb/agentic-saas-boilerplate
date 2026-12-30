/**
 * The two addresses every mail this product sends carries: who it is from,
 * and where a reply or a question goes. Both ship as placeholders on a
 * reserved domain, so a fresh checkout can never mail a domain somebody else
 * owns; production refuses to start until both are real.
 */
export interface MailIdentity {
  /** `mailConfig.fromAddress`: `Name <local@domain>` or a bare address. */
  fromAddress: string
  /** `SUPPORT_EMAIL`: the reply-to, and the address the site shows. */
  supportEmail: string
}

/** Where each address is set, for the refusal that tells an operator. */
export const MAIL_IDENTITY_FILES = {
  fromAddress: "apps/api/src/modules/mail/mail.config.ts",
  supportEmail: "packages/shared/src/constants/app.ts",
} as const

/**
 * Top-level names set aside for testing and documentation (RFC 2606, RFC
 * 6761): no mail server accepts mail for a domain under one of them.
 */
const RESERVED_TOP_LEVEL = ["test", "example", "invalid", "localhost"]

/** The second-level names RFC 2606 reserves beside them. */
const RESERVED_DOMAINS = ["example.com", "example.net", "example.org"]

/** The domain of `Name <local@domain>` or `local@domain`; `null` without one. */
export function addressDomain(address: string): string | null {
  const bracketed = /<([^<>]*)>\s*$/.exec(address)
  const bare = (bracketed?.[1] ?? address).trim()
  const at = bare.lastIndexOf("@")
  if (at <= 0) return null
  const domain = bare
    .slice(at + 1)
    .replace(/\.$/, "")
    .toLowerCase()
  return /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(domain) ? domain : null
}

/** Whether mail to or from `domain` can never be delivered. */
export function isReservedDomain(domain: string): boolean {
  const labels = domain.split(".")
  return (
    RESERVED_TOP_LEVEL.includes(labels[labels.length - 1] ?? "") ||
    RESERVED_DOMAINS.some(
      (reserved) => domain === reserved || domain.endsWith(`.${reserved}`)
    )
  )
}

function isPlaceholder(address: string): boolean {
  const domain = addressDomain(address)
  return domain === null || isReservedDomain(domain)
}

/**
 * Why this identity cannot go to production, or `null` when it can. The
 * refusal names both files whichever address is at fault: the two are set
 * together, once, when a product gets its sending domain.
 */
export function mailIdentityProblem(identity: MailIdentity): string | null {
  const placeholders = [
    { what: "the sender", value: identity.fromAddress },
    { what: "the support address", value: identity.supportEmail },
  ].filter(({ value }) => isPlaceholder(value))
  if (placeholders.length === 0) return null
  return [
    "Account mail cannot go out under a placeholder address when NODE_ENV=production:",
    ...placeholders.map(
      ({ what, value }) => `✖ ${what} is "${value}", a placeholder`
    ),
    `Both are set in code, not in the environment: the sender is fromAddress in ${MAIL_IDENTITY_FILES.fromAddress}, the support address is SUPPORT_EMAIL in ${MAIL_IDENTITY_FILES.supportEmail}.`,
    "Names ending in .test, .example, .invalid and .localhost, and example.com, .net and .org, are reserved: no mail server accepts mail for them. Use a domain you have verified with your mail provider, commit, and deploy again.",
  ].join("\n")
}
