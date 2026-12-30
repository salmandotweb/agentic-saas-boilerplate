/**
 * Names, wire constants and budgets both apps must agree on. `pnpm
 * init:project` rewrites the product name everywhere it is spelled; the
 * values below are where the running code reads it from.
 */
export const APP_NAME = "Acme"

/** One line, reused by the marketing site, metadata and email footers. */
export const APP_TAGLINE =
  "The fastest way from idea to a product your team can ship."

/**
 * Where support mail goes: shown on the site and used as the reply-to. A
 * placeholder on a reserved domain until this product has one: a production
 * API with a public `APP_URL` refuses to start while this, or the sender in
 * `apps/api/src/modules/mail/mail.config.ts`, is on a reserved name.
 */
export const SUPPORT_EMAIL = "support@acme.test"

/**
 * The shortest password the API takes (`authConfig.password.minLength`,
 * checked in `auth/core/password.ts`); the web says it under every new
 * password field before the first submit.
 */
export const PASSWORD_MIN_LENGTH = 8

/** Global prefix + URI version used by the NestJS API (e.g. `/api/v1/projects`). */
export const API_PREFIX = "api"
export const API_VERSION = "1"
export const API_BASE_PATH = `/${API_PREFIX}/v${API_VERSION}`

/** Swagger UI, served outside production; the document is `${API_DOCS_PATH}-json`. */
export const API_DOCS_PATH = `/${API_PREFIX}/docs`

/** Name of the httpOnly session cookie issued by the API. */
export const SESSION_COOKIE_NAME = "acme_session"

/** Header the web app sets on state-changing requests (checked with `Origin`). */
export const BROWSER_MARKER_HEADER = "X-Requested-With"
export const BROWSER_MARKER_VALUE = "acme-web"

/** Ties a log line, a problem document and a queued job to one request. */
export const REQUEST_ID_HEADER = "X-Request-Id"

/**
 * Makes a `POST` safe to retry (architecture 04 § Idempotency): the same key
 * with the same request is answered with the first status and body. Every
 * `POST` that creates something takes it.
 */
export const IDEMPOTENCY_KEY_HEADER = "Idempotency-Key"

/**
 * Keyset pagination (every list endpoint): the client follows `next_cursor`
 * while `has_more`, and may ask for fewer rows but never more.
 */
export const DEFAULT_PAGE_SIZE = 25
export const MAX_PAGE_SIZE = 100
