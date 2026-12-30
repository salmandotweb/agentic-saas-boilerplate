import { PASSWORD_MIN_LENGTH } from "@acme/shared/constants/app"

/**
 * Config, not env: none of these vary between two deployments of the same
 * code. Secrets and per-environment infrastructure belong in
 * `src/config/env.ts`; everything here is a decision we made once.
 */
export const authConfig = {
  /** The browser cookie. Prefixed so it is obvious in a devtools list. */
  cookieName: "acme_session",
  /** Sliding window: a session lives this long from its last touch. */
  sessionTtlDays: 30,
  /** `last_seen_at` is written at most this often, to spare the write path. */
  sessionTouchIntervalMinutes: 15,
  /** Past this age a live session has its expiry pushed out again. */
  sessionRenewAfterDays: 7,
  /** How long the OAuth state and PKCE verifier cookie survives. */
  oauthStateTtlMinutes: 10,
  /** Sessions a single account may hold at once; the oldest is evicted. */
  maxSessionsPerUser: 20,

  /** The shortest is shared, so the web states the same rule it enforces. */
  password: {
    minLength: PASSWORD_MIN_LENGTH,
    maxLength: 128,
  },

  /**
   * Argon2id parameters. OWASP's 2024 baseline: 19 MiB, t=2, p=1. Raising
   * these is a code change plus a rehash-on-login path, never a config flip.
   */
  argon2: {
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
    outputLength: 32,
  },

  /** Failed sign-in attempts per address before the route starts refusing. */
  loginAttempts: {
    limit: 10,
    windowMinutes: 15,
  },

  /** Bytes of entropy in a session secret before hex encoding. */
  sessionSecretBytes: 32,

  /**
   * How long an emailed `auth_tokens` link works. A reset link is short
   * because it can take over the account; `magic_link` is Later.
   */
  tokenTtlHours: {
    verify_email: 24,
    password_reset: 1,
  },

  /** Bytes of entropy in an emailed token before base64url encoding. */
  tokenBytes: 32,

  /**
   * The prune of rows that have stopped meaning anything
   * (`prune-auth-records`, architecture 03 § Deletion and retention): a
   * session, an emailed token or an OAuth state past its expiry is already
   * refused, and a sign-in failure older than `loginAttempts.windowMinutes`
   * is no longer counted, so deleting one changes no answer.
   */
  prune: {
    /** How often the prune runs. */
    everyMs: 60 * 60_000,
    /** The most rows of each of the four tables one pass deletes. */
    batchSize: 500,
    /** The most passes one run makes; a larger backlog goes next time. */
    maxBatches: 20,
  },
} as const
