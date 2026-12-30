export const APP_NAME = "Acme"

/** Global prefix + URI version used by the API (e.g. `/api/v1/health`). */
export const API_PREFIX = "api"
export const API_VERSION = "1"
export const API_BASE_PATH = `/${API_PREFIX}/v${API_VERSION}`

/** Where Swagger UI and the raw document are served (outside production). */
export const DOCS_PATH = `${API_PREFIX}/docs`
export const DOCS_JSON_PATH = `${API_PREFIX}/docs-json`

/**
 * Headers the browser may send, and the ones it may read back. `X-Request-Id`
 * appears in both: the web app echoes the id it was given into a support
 * report, so a user's screenshot names a line in our logs.
 */
export const CORS_ALLOWED_HEADERS = [
  "Authorization",
  "Content-Type",
  "Idempotency-Key",
  "X-Request-Id",
  "X-Requested-With",
] as const

export const CORS_EXPOSED_HEADERS = [
  "X-Request-Id",
  "X-RateLimit-Limit",
  "X-RateLimit-Remaining",
  "X-RateLimit-Reset",
  "Retry-After",
] as const
