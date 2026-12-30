import { MODEL_PROVIDER } from "@acme/shared/constants/enums"
import { z } from "zod"

import { outboundHttpConfig } from "../common/http/outbound-http.config.js"

/** The five that turn billing on together (architecture 11). */
const DODO_PAYMENTS_VARIABLES = 5

function dodoPaymentsValues(env: {
  DODO_PAYMENTS_API_KEY?: string | undefined
  DODO_PAYMENTS_WEBHOOK_SECRET?: string | undefined
  DODO_PAYMENTS_API_URL?: string | undefined
  DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID?: string | undefined
  DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID?: string | undefined
}): (string | undefined)[] {
  return [
    env.DODO_PAYMENTS_API_KEY,
    env.DODO_PAYMENTS_WEBHOOK_SECRET,
    env.DODO_PAYMENTS_API_URL,
    env.DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID,
    env.DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID,
  ]
}

/**
 * Where a fresh checkout runs: the web app and the API on this machine. They
 * stand in for the four variables below outside production only. A production
 * process that booted on them would mail links to `localhost`, set a cookie
 * no browser sends back and count every caller as one address, with nothing
 * in its logs to say so.
 */
const LOCAL_WEB_ORIGIN = "http://localhost:3000"
const LOCAL_API_ORIGIN = "http://localhost:4000"

/** `name` has to be set by the deployment itself, never taken from a default. */
function requiredInProduction(name: string, what: string) {
  return {
    message: `${name} is required when NODE_ENV=production: ${what}`,
    path: [name],
  }
}

/** A URL variable parsed, or nothing for a value the URL rules refuse. */
function urlOf(value: string | undefined): URL | undefined {
  if (!value) return undefined
  try {
    return new URL(value)
  } catch {
    return undefined
  }
}

/** Whether a browser would send a cookie set for `domain` to `host`. */
function isWithin(host: string, domain: string): boolean {
  const parent = domain.replace(/^\./, "").toLowerCase()
  return host === parent || host.endsWith(`.${parent}`)
}

/**
 * Only secrets and per-environment infrastructure belong here (see
 * `apps/api/AGENTS.md` → "Environment variables"). Tuning values — timeouts,
 * concurrency, retention, page sizes — live in `*.config.ts` files next to
 * the module that uses them.
 */
export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    DATABASE_URL: z.url(),
    /** Owner credential for the migration CLI and test provisioning only. */
    DATABASE_MIGRATION_URL: z.url().optional(),
    /**
     * Comma-separated browser origins allowed by CORS and by the CSRF check.
     * Required in production; elsewhere the local web app.
     */
    CORS_ORIGIN: z.string().min(1).optional(),
    /**
     * How many reverse proxies sit in front of this service. Express reads the
     * client address from that many entries at the right of
     * `X-Forwarded-For`; with `0` it uses the socket peer, which behind a
     * proxy is the proxy itself — the same address for every caller, so every
     * per-address rate limit would count the whole world as one client. Set
     * it to the real number of hops in each deployment; a number larger than
     * the truth lets a caller spoof its own address. Required in production,
     * `0` included; elsewhere `0`.
     */
    TRUSTED_PROXY_HOPS: z.coerce.number().int().min(0).max(8).optional(),
    /**
     * Public web origin: emails, invite links and post-login redirects.
     * Required in production; elsewhere the local web app.
     */
    APP_URL: z.url().optional(),
    /**
     * Browser auth origin: OAuth callbacks (may be the web reverse proxy).
     * Required in production; elsewhere the local API.
     */
    API_URL: z.url().optional(),
    /**
     * The parent domain the session cookie is shared across, for the one
     * topology that needs it: the API on a host of its own beside the web
     * app's (`api.example.com` and `app.example.com` take `.example.com`).
     * Leave unset behind the web reverse proxy, the default, and on
     * localhost: the cookie is then host-only.
     */
    SESSION_COOKIE_DOMAIN: z.string().min(1).optional(),
    /** OAuth providers are optional; the sign-in button is hidden when unset. */
    GITHUB_CLIENT_ID: z.string().min(1).optional(),
    GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
    GOOGLE_CLIENT_ID: z.string().min(1).optional(),
    GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
    /**
     * Worker-only model credentials (architecture 10). A provider can be
     * absent; worker startup checks keys only for MODEL_PROVIDERS_CONFIGURED's
     * providers, and the API process never needs them.
     */
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    OPENAI_API_KEY: z.string().min(1).optional(),
    /**
     * The providers this deployment's worker can reach: a non-secret signal
     * set on both the API and the worker, so the API can refuse a generation
     * it knows no worker could run.
     */
    MODEL_PROVIDERS_CONFIGURED: z
      .string()
      .default("")
      .transform((value) =>
        value.trim() === "" ? [] : value.split(",").map((part) => part.trim())
      )
      .pipe(z.array(z.enum(MODEL_PROVIDER))),
    /**
     * How long a provider stream may stay silent before the call fails,
     * bounded by the transport's whole-stream ceiling. An env var because
     * egress differs between deployments: a staging network behind a slower
     * path needs more.
     */
    AI_PROVIDER_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .positive()
      .max(outboundHttpConfig.streamMaxTimeoutMs)
      .default(120000),
    /**
     * Resend API key. With it the worker sends mail through `OutboundHttp`;
     * optional outside production: without it, emails are written to the log
     * instead of being sent, each with its link in development.
     */
    RESEND_API_KEY: z.string().startsWith("re_").optional(),
    /**
     * Dodo Payments (architecture 11): optional, but as a set of five. With
     * all of them the owner can buy Pro through the provider's hosted
     * checkout; with none, billing says it is not set up and every plan is set
     * by hand. The key and the webhook's signing secret are secrets; the
     * origin picks the provider's test or live environment, and the two
     * product ids are that environment's Pro prices, so each differs between
     * deployments.
     */
    DODO_PAYMENTS_API_KEY: z.string().min(1).optional(),
    /** The webhook endpoint's signing secret: base64, `whsec_` prefix optional. */
    DODO_PAYMENTS_WEBHOOK_SECRET: z
      .string()
      .regex(/^(?:whsec_)?[A-Za-z0-9+/]+={0,2}$/, {
        message:
          "DODO_PAYMENTS_WEBHOOK_SECRET must be the endpoint's signing secret: base64, with or without its whsec_ prefix",
      })
      .optional(),
    DODO_PAYMENTS_API_URL: z
      .enum(["https://test.dodopayments.com", "https://live.dodopayments.com"])
      .optional(),
    DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,256}$/)
      .optional(),
    DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID: z
      .string()
      .regex(/^[A-Za-z0-9_-]{1,256}$/)
      .optional(),
    /**
     * Key material the API derives its signing keys from — list cursors
     * today (`common/http/cursor.ts`), and whatever else you seal. One or
     * more comma-separated `<id>:<base64 of 32 bytes>` entries; the first is
     * the write key and every listed id can still read, which is what makes
     * rotation possible. Required in production; outside it an unset value
     * falls back to a published development key and says so at boot.
     */
    APP_ENCRYPTION_KEY: z
      .string()
      .min(1)
      .refine(
        (value) =>
          value.split(",").every((entry) => {
            const separator = entry.indexOf(":")
            if (separator <= 0) return false
            const id = entry.slice(0, separator)
            const material = entry.slice(separator + 1)
            if (!/^[a-z][a-z0-9]{0,7}$/.test(id)) return false
            try {
              return Buffer.from(material, "base64").length === 32
            } catch {
              return false
            }
          }),
        {
          message:
            "APP_ENCRYPTION_KEY must be comma-separated <id>:<base64 of 32 bytes> entries",
        }
      )
      .optional(),
  })
  .refine(
    (env) => env.NODE_ENV !== "production" || env.CORS_ORIGIN,
    requiredInProduction(
      "CORS_ORIGIN",
      "the web app's public origin, for example https://app.example.com"
    )
  )
  .refine(
    (env) =>
      env.NODE_ENV !== "production" || env.TRUSTED_PROXY_HOPS !== undefined,
    requiredInProduction(
      "TRUSTED_PROXY_HOPS",
      "the number of reverse proxies in front of this service, 0 when it is reached directly"
    )
  )
  .refine(
    (env) => env.NODE_ENV !== "production" || env.APP_URL,
    requiredInProduction(
      "APP_URL",
      "the web app's public origin, for example https://app.example.com"
    )
  )
  .refine(
    (env) => env.NODE_ENV !== "production" || env.API_URL,
    requiredInProduction(
      "API_URL",
      "the origin the browser reaches this API on: the web app's own behind its proxy"
    )
  )
  .refine(
    (env) => {
      if (env.NODE_ENV !== "production" || env.SESSION_COOKIE_DOMAIN) {
        return true
      }
      const app = urlOf(env.APP_URL)
      const api = urlOf(env.API_URL)
      // A cookie's host has no port: one host on two ports shares it.
      return !app || !api || app.hostname === api.hostname
    },
    {
      message:
        "API_URL and APP_URL name different hosts and SESSION_COOKIE_DOMAIN is unset: the session cookie would belong to the API's host alone, the web app would never receive it, and every sign-in would land back on the sign-in page. Behind the web app's proxy (the default), set API_URL to the same origin as APP_URL. With the API on its own subdomain, set SESSION_COOKIE_DOMAIN to the parent domain both share, for example .example.com",
      path: ["API_URL"],
    }
  )
  .refine(
    (env) => {
      const domain = env.SESSION_COOKIE_DOMAIN
      if (env.NODE_ENV !== "production" || !domain) return true
      return [urlOf(env.APP_URL), urlOf(env.API_URL)].every(
        (url) => !url || isWithin(url.hostname, domain)
      )
    },
    {
      message:
        "SESSION_COOKIE_DOMAIN must be a parent domain of both API_URL and APP_URL, for example .example.com for api.example.com and app.example.com: a browser refuses a cookie for a domain the API is not under, and never sends it to a web app outside it",
      path: ["SESSION_COOKIE_DOMAIN"],
    }
  )
  .refine(
    (env) => {
      const app = urlOf(env.APP_URL)
      if (env.NODE_ENV !== "production" || !env.CORS_ORIGIN || !app) {
        return true
      }
      return env.CORS_ORIGIN.split(",")
        .map((origin) => origin.trim())
        .includes(app.origin)
    },
    {
      message:
        "CORS_ORIGIN must list APP_URL's origin exactly, scheme and host with no path or trailing slash: every write the web app makes carries it as its Origin, and the CSRF check refuses any other",
      path: ["CORS_ORIGIN"],
    }
  )
  .refine((env) => env.NODE_ENV !== "production" || env.RESEND_API_KEY, {
    message: "RESEND_API_KEY is required when NODE_ENV=production",
    path: ["RESEND_API_KEY"],
  })
  .refine((env) => env.NODE_ENV !== "production" || env.APP_ENCRYPTION_KEY, {
    message: "APP_ENCRYPTION_KEY is required when NODE_ENV=production",
    path: ["APP_ENCRYPTION_KEY"],
  })
  .refine((env) => !!env.GITHUB_CLIENT_ID === !!env.GITHUB_CLIENT_SECRET, {
    message: "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must be set together",
    path: ["GITHUB_CLIENT_SECRET"],
  })
  .refine((env) => !!env.GOOGLE_CLIENT_ID === !!env.GOOGLE_CLIENT_SECRET, {
    message: "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set together",
    path: ["GOOGLE_CLIENT_SECRET"],
  })
  .refine(
    (env) => {
      const set = dodoPaymentsValues(env).filter(Boolean).length
      return set === 0 || set === DODO_PAYMENTS_VARIABLES
    },
    {
      message:
        "Set all five DODO_PAYMENTS_* variables together, or none to leave billing unconfigured",
      path: ["DODO_PAYMENTS_API_KEY"],
    }
  )
  .refine(
    (env) =>
      !env.DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID ||
      env.DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID !==
        env.DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID,
    {
      message:
        "DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID and DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID must be two products",
      path: ["DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID"],
    }
  )
  // Last, so every rule above sees what the deployment set and not a
  // stand-in: outside production the four fall back to a local checkout.
  .transform((env) => ({
    ...env,
    CORS_ORIGIN: env.CORS_ORIGIN ?? LOCAL_WEB_ORIGIN,
    TRUSTED_PROXY_HOPS: env.TRUSTED_PROXY_HOPS ?? 0,
    APP_URL: env.APP_URL ?? LOCAL_WEB_ORIGIN,
    API_URL: env.API_URL ?? LOCAL_API_ORIGIN,
  }))

export type Env = z.infer<typeof envSchema>

/**
 * Passed to `ConfigModule.forRoot({ validate })`, so a bad environment fails
 * the boot instead of the first request. Blank values (`GOOGLE_CLIENT_ID=`)
 * count as unset, so placeholder lines in `.env` do not stop the API.
 */
export function validateEnv(config: Record<string, unknown>): Env {
  const withoutBlanks = Object.fromEntries(
    Object.entries(config).filter(([, value]) => value !== "")
  )
  const result = envSchema.safeParse(withoutBlanks)
  if (!result.success) {
    throw new Error(
      `Invalid environment variables:\n${z.prettifyError(result.error)}`
    )
  }
  return result.data
}
