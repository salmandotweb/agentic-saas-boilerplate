# 07 · Security

**Scope refs:** 01, 05, 10 · **Decisions:** ADR-005, ADR-007, ADR-010

The controls that keep one customer's data from another, a browser from being
used against its own user, the server from being used against its own network,
and secrets out of the logs. Tenant isolation, the largest of them, is
architecture 02; this file is the rest, and each section names what enforces
it.

## Threats and where they are met

| Threat                                            | Defence                                                                                                                                             | Where                       |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Reading or writing another Workspace's rows       | the tenant transaction, row-level security, the runtime role, explicit predicates                                                                   | architecture 02             |
| A cross-site request riding the session cookie    | `SameSite=Lax`, and `Origin` plus `X-Requested-With` on every write                                                                                 | § CSRF                      |
| A stolen cookie or database dump                  | `HttpOnly` cookies; only secrets' SHA-256 stored; revocable sessions                                                                                | § Session cookies           |
| Guessing passwords                                | Argon2id; the per-address lockout; rate limits                                                                                                      | § Passwords, § Rate limits  |
| Learning which addresses have accounts            | one `401` for both failures; `202` from reset; the lockout counts unknown addresses the same                                                        | architecture 02             |
| The server fetching an internal address (SSRF)    | `OutboundHttp`: public addresses only, pinned; no redirects                                                                                         | § Outbound requests         |
| Secrets in logs                                   | redaction by name, `scrubUrl`, an error serializer that drops bound values                                                                          | § Logging and redaction     |
| Script injection, framing, mixed content          | a Content-Security-Policy, `frame-ancestors 'none'`, HSTS; React's escaping                                                                         | § Browser                   |
| SQL injection                                     | Drizzle's parameterised queries; the `sql` template binds values; strict Zod input                                                                  | architecture 03, 04         |
| A forged billing webhook                          | a Standard Webhooks signature over the raw body, and a timestamp within five minutes                                                                | architecture 11             |
| A customer's details piling up in stored webhooks | `billing_events` keeps an event's type and the ids it names (`storedEventPayload`); the worker reads the subscription from Dodo when it applies one | architecture 11             |
| A prompt that smuggles instructions into a model  | untrusted content wrapped as data (`untrustedData`)                                                                                                 | architecture 10             |
| A vulnerable dependency                           | `pnpm audit` in CI; Dependabot; install scripts allowed only by name                                                                                | § Secrets and configuration |

## CSRF

`SameSite=Lax` stops a cross-site form from carrying the session cookie on a
`POST`, and two further checks run on every `POST`, `PATCH` and `DELETE` that
carries no bearer token, in `common/auth/origin.ts`, applied by `AccessGuard`:

1. **`Origin` must be in `CORS_ORIGIN`.** A browser sets it on every such
   request and a page cannot forge it; an absent header fails.
2. **`X-Requested-With: acme-web` must be present.** A form on another site
   cannot set a custom header without a CORS preflight, and a preflight
   against this API's CORS policy fails, so this is a second lock rather than a
   repeat of the first. `apps/web/lib/api.ts` sends it on every request.

Public writes are held to the same pair, because signing in, signing up and
spending an emailed token all set a cookie a cross-site form could otherwise
plant. Neither check can be satisfied from another origin, so there is no CSRF
token to mint, rotate or forget. A bearer service token skips both: no browser
attaches it on its own. So does a provider's webhook (`@SignedWebhook()`),
which no browser sends and which acts for no caller: its handler
authenticates it by the provider's signature over the raw body instead
(architecture 11 § The webhook). The header's name and value are
`BROWSER_MARKER_HEADER` and `BROWSER_MARKER_VALUE` in
`@acme/shared/constants/app`, so a future non-browser client sends the same
constant rather than a copied string.

## Session cookies

| Cookie                  | Attributes                                                                                   | Holds                                          |
| ----------------------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `acme_session`          | `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` when `API_URL` is `https:`, optional `Domain` | the session secret; only its SHA-256 is stored |
| `acme_oauth_<provider>` | the same attributes, ten minutes                                                             | the PKCE verifier binding one OAuth round trip |
| `acme_left`             | set by the web, read once                                                                    | why this browser was signed out                |

The cookie attributes are built in one place (`modules/auth/core/cookies.ts`)
and a cleared cookie repeats them, or the browser would keep the old one.
Lifetimes, sliding and revocation are architecture 02 § Sessions.

The web app has to receive the cookie the API sets: its `proxy.ts` gates the
product on it and its server components forward it. Two topologies make that
true, and production refuses to boot on anything else
(`apps/api/src/config/env.ts`):

- **One origin, the default.** The browser reaches the API through the web
  app's `/api/v1` rewrite, so `API_URL` is the same origin as `APP_URL` and
  `SESSION_COOKIE_DOMAIN` stays unset: the cookie is host-only and belongs to
  the web host. This is the only one that works on hosts a platform generates
  (`*.up.railway.app`), which share no parent a browser accepts a cookie for.
- **Two origins.** The API is on a subdomain of its own beside the web app's
  (`api.example.com`, `app.example.com`) and `SESSION_COOKIE_DOMAIN` is the
  parent both share (`.example.com`), which every other subdomain of it then
  receives the cookie on too.

With two hosts and no shared domain the cookie would belong to the API's host
alone, and every sign-in would succeed and land back on the sign-in page; the
boot check names both ways out. It also holds `SESSION_COOKIE_DOMAIN` to a
parent of both hosts, and `CORS_ORIGIN` to listing `APP_URL`'s origin, which
is the `Origin` every write from the web app carries
([CSRF](#csrf)).

## Passwords

- **Hashing.** Argon2id (`@node-rs/argon2`), 19 MiB, two iterations, one lane,
  32-byte output: OWASP's 2024 baseline, in `modules/auth/auth.config.ts`.
  Raising the parameters is a code change plus a rehash-on-sign-in path,
  never a configuration flip. A malformed digest reads as a wrong password,
  never as a `500` that tells an attacker the account exists.
- **Rules** (`auth/core/password.ts`): at least 8 characters
  (`PASSWORD_MIN_LENGTH`, which the web states under every new-password
  field), at most 128, not one of the handful every breach list holds, not
  containing the address's local part. Length beats composition rules.
- **Changing it** needs the current password, which counts as a failed
  sign-in when wrong, and revokes every other session; a reset revokes every
  session and signs this browser in.
- **Sessions and emailed tokens** are 32 random bytes each, stored as SHA-256.
  A slow hash would add nothing to 256 bits of entropy, and the session lookup
  runs on every request.

## Rate limits

Two layers, both in PostgreSQL so every replica shares them:

- **Request rate** (`RateLimitGuard`, before authentication): 30 requests a
  minute per address on the public `/auth/*` routes, 300 a minute per session,
  service token or address on everything else; past it `429 rate_limited` with
  `Retry-After` (architecture 04 § Rate limiting).
- **Sign-in lockout** (`auth/core/login-lockout.ts`): 10 failed checks per
  address in 15 minutes, counted before any account is looked up
  (architecture 02 § Password sign-in).

The client address is Express's `req.ip`, resolved through
`TRUSTED_PROXY_HOPS` — the number of proxies in front of this service that
add themselves to `X-Forwarded-For`. With `0` behind a proxy every caller
shares the proxy's address; a number larger than the truth lets a caller
choose its own. The web app's `/api/v1` proxy passes the header on and adds
no entry, so it is not counted. Production requires the variable, and no
value is assumed for a host: `deploy/railway/README.md` § The client address
is the check that confirms one. Nothing reads `X-Forwarded-For` directly.

## Outbound requests

Every call out of `api` and `worker` — Resend, the OAuth exchanges, the model
providers, Dodo Payments — goes through `OutboundHttp`
(`common/http/outbound-http.ts`, provided by `OutboundHttpModule`):

- **Public addresses only.** The name is resolved here and every address it
  resolves to is checked against `address-policy.ts` — loopback, private,
  carrier-grade NAT, link-local, the cloud metadata address, documentation,
  benchmarking, multicast and reserved ranges, and the same in IPv6, including
  IPv4 addresses carried in IPv6 — and the request fails if any is refused. The
  socket's lookup is then **pinned** to the addresses that were checked, so a
  second DNS answer cannot swap in another between the check and the connect
  (DNS rebinding). TLS still verifies the certificate against the hostname.
- **`https:` only**, and no user info in the URL.
- **Timeouts**: 3 s to resolve, connect and finish TLS; 10 s for a whole call
  (a caller may ask for less, never more); 120 s for a provider stream, capped
  at 600 s whatever the caller asks.
- **Size caps both ways**: a request body over 256 KiB is refused before any
  I/O; a response over 1 MiB is refused as soon as it is known to be, never
  buffered whole. A provider stream is read as it arrives and held nowhere,
  so its cap is its own, 16 MiB (`streamMaxResponseBytes`): a model's reply
  arrives as one event for every few tokens, and the cap is sized from the
  most output a caller asks for (architecture 10 § Model bindings).
- **No redirects.** A `3xx` is a failure: following it would re-open every
  check above against an address the peer chose.
- **A circuit per host** (`HostCircuits`): five retryable failures in a row
  open it for 30 s, during which calls fail at once without being made, with
  `retryAfterMs`; then one trial call decides. In memory, per process.
- **Never inside a tenant scope** (`OutboundInScopeError`): the scope's pooled
  connection would be held across the network's latency.

It does not retry: a caller on a queue retries through BullMQ, reading
`OutboundHttpError.retryable` (architecture 06 § Failure). Its only test seam,
`OutboundHttp.forTests`, admits loopback and plain `http:` for a server a spec
starts on this machine, and lint refuses it outside `*.spec.ts` and `test/**`.

Lint (`apps/api/eslint.config.js`) refuses everything else that could make a
request: global `fetch` and `WebSocket`, bare or through `globalThis`;
`node:http`, `node:https` and `node:http2`; the client libraries `undici`,
`axios`, `node-fetch`, `got` and `superagent`; and the vendor SDKs that make
their own requests, `resend`, `openai` and `@anthropic-ai/sdk` — imported
whole, by a subpath or with `import()`. A new dependency that makes its own
requests joins the list in the change that adds it (ADR-010 records how an
SDK could come back).

## Logging and redaction

Both services write one JSON object per line (architecture 09 §
Observability). What never reaches a line:

- **Sensitive names**, wherever they appear: `authorization`, `cookie`,
  `secret`, `token`, `password`, `key`, `apiKey`, `api_key`, `prompt` and
  `payload` (`telemetry/logger.config.ts`) are `[redacted]` at the root of a
  line and one level down by pino's redaction paths, and at any depth of an
  error, to four levels, by the `err` serializer, past which an object is
  `[truncated]`. `prompt` and `payload` are this product's own: a prompt is a
  customer's words, and a payload is whatever someone attached. Add a name to
  the list rather than remembering not to log it.
- **Bound values**: the `err` serializer (`telemetry/error-serializer.ts`)
  drops the parameters Drizzle writes into a failed query's message, and a
  driver error's `detail`, which quotes the row it refused.
- **Credentials in URLs**: every URL goes through `scrubUrl`
  (`@acme/shared/logging`), shared by both apps — an invitation token in the
  path (`/api/v1/invitations/…`, `/invite/…`), every query value named in
  `SENSITIVE_QUERY_NAMES` in any case, and a path nested in a `next` parameter
  — and the API also censors `code` and `state` on every path.
- **Headers and bodies**: the access line is a flat record of chosen fields,
  never the serialised request or response.

The one line that carries a credential on purpose is the log transport's in
**development**: with `RESEND_API_KEY` unset, its `link` is the mail's
verify, reset or invitation link, unscrubbed, so a developer can follow it.
`test` and `production` never get it. `test/log-redaction.e2e-spec.ts` boots
the app with production's logger options at the most verbose level, drives it
through sign-up, verification, an invitation, a Project, a reset, a server
fault and credential-carrying paths with planted secrets, runs the jobs they
queued through their processors and a stub of Resend, and fails on any secret
in any line.

The web's server logger (`apps/web/lib/logger.ts`) applies the same list plus
`set-cookie`, and `instrumentation.ts` scrubs the path of every server error.

## Browser

The web server sets these headers on every page (`apps/web/lib/security-headers.ts`,
applied in `next.config.ts`):

| Header                       | Value                                                                                                                                                                                                                                                                                                                       |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Security-Policy`    | `default-src 'self'`; `script-src 'self' 'unsafe-inline'`; `style-src 'self' 'unsafe-inline'`; `img-src 'self' data: blob: https:`; `font-src 'self' data:`; `connect-src 'self'` and the API's origin; `frame-ancestors 'none'`; `base-uri 'self'`; `form-action 'self'`; `object-src 'none'`; `upgrade-insecure-requests` |
| `Strict-Transport-Security`  | `max-age=31536000; includeSubDomains`, outside development                                                                                                                                                                                                                                                                  |
| `X-Content-Type-Options`     | `nosniff`                                                                                                                                                                                                                                                                                                                   |
| `Referrer-Policy`            | `strict-origin-when-cross-origin`                                                                                                                                                                                                                                                                                           |
| `X-Frame-Options`            | `DENY`, for browsers that predate `frame-ancestors`                                                                                                                                                                                                                                                                         |
| `Permissions-Policy`         | camera, microphone, geolocation, payment, USB and topics all off                                                                                                                                                                                                                                                            |
| `Cross-Origin-Opener-Policy` | `same-origin`                                                                                                                                                                                                                                                                                                               |

The policy allows inline scripts and styles because the App Router streams its
payload in inline `<script>` tags and `next/font` inlines its `@font-face`; a
nonce-based policy would make every page dynamic. What it still pins down:
only this origin runs a script or frames the app, the browser talks to this
origin and the API's alone, and no plugin, `<base>` or cross-origin form post
is allowed. Development adds `'unsafe-eval'` (React Refresh) and the dev
server's socket, and drops HSTS and the upgrade. Avatars are any `https:`
image a User links, so images are open.

The API sets its own headers with `helmet`, its Content-Security-Policy
enforced in production only, where Swagger UI — which needs inline scripts —
is not served; the worker's health listener uses helmet's defaults. Problem documents carry
`Cache-Control: private, no-store` and `Referrer-Policy: no-referrer`, and a
service token's creation answer `Cache-Control: no-store`. CORS allows exactly
the origins in `CORS_ORIGIN`, with credentials, and exactly the headers the
registry's [HTTP names](00-registry.md#http-names) table holds.

## Secrets and configuration

- **Env vars are for secrets and per-environment infrastructure only**
  (ADR-007), declared in a Zod schema (`apps/api/src/config/env.ts`,
  `apps/web/lib/env.ts`); the API refuses to boot on an invalid environment.
  Production requires `RESEND_API_KEY` and `APP_ENCRYPTION_KEY`, and the four
  that describe where it runs — `CORS_ORIGIN`, `APP_URL`, `API_URL` and
  `TRUSTED_PROXY_HOPS` — set explicitly: outside production they fall back to
  a local checkout's, and a production process that fell back to `localhost`
  would boot and then fail every sign-in. Each OAuth
  pair is all-or-nothing, and so are the five `DODO_PAYMENTS_*` variables,
  whose two Pro products must differ, whose webhook secret must be base64
  (`whsec_` optional) and whose API origin must be Dodo's test or live one.
- **The mail addresses are code, not env** — the sender is `fromAddress` in
  `apps/api/src/modules/mail/mail.config.ts`, the support address
  `SUPPORT_EMAIL` in `packages/shared/src/constants/app.ts` — and both ship on
  a reserved name (`acme.test`), so a fresh checkout cannot mail a domain
  somebody else owns. Production refuses to boot while either is on a reserved
  name (`.test`, `.example`, `.invalid`, `.localhost`, `example.com`), in the
  same refusal as a bad environment (`config/validate-boot.ts`). The one
  production boot that takes a placeholder is a rehearsal on the machine
  itself — `APP_URL` on `localhost`, `127.0.0.1` or `[::1]`, as the Compose
  file and CI's image job start it — which nobody outside can reach; it logs
  one error-level line naming both files. There is no switch: the rule reads
  the origin the deployment already declares.
- **The database has two credentials**: the owner's
  (`DATABASE_MIGRATION_URL`) for migrations only, and the runtime role's
  (`DATABASE_URL`) for everything else (architecture 02 § Row-level security).
  Give the owner's to the migration step and nothing else.
- **Model provider keys live in the worker alone**; the API needs only the
  non-secret `MODEL_PROVIDERS_CONFIGURED` (ADR-010).
- **`APP_ENCRYPTION_KEY`** is one or more `<id>:<base64 of 32 bytes>` entries;
  the first signs and every listed id still verifies, so rotation is a new
  first entry and, after the longest-lived value has expired, dropping the
  old one. `pnpm env:init` generates it and the runtime role's password
  locally.
- **`NEXT_PUBLIC_*` values are public**: they are inlined into the browser
  bundle at build time, so a secret never goes behind that prefix.
- **Randomness** comes from `node:crypto` (or Web Crypto in shared code);
  `Math.random` is banned by lint in the API, since the distance between "just
  an id" and "a session secret" is one refactor.
- **Dependencies**: CI fails on a high-severity advisory in a production
  dependency (`pnpm audit --prod --audit-level=high`); Dependabot proposes
  weekly updates; `pnpm-workspace.yaml` allows install scripts only for the
  packages it names.
- **Committed files**: `.env` files are ignored by git and by the Docker build
  context; only `.env.example` files are committed.

## Invariants

1. Every write from a cookie carries an allowed `Origin` and the browser
   marker, public routes included, a `@SignedWebhook()` route aside (`common/auth/access.guard.spec.ts`;
   every e2e suite that writes sets both).
2. `OutboundHttp` refuses every non-public address, pinned against rebinding,
   and no other client can make a request (`common/http/address-policy.spec.ts`,
   one case per range; `outbound-http.spec.ts`; the lint rule, proved by
   `eslint.config.spec.ts`).
3. No log line carries a secret, a header, a body, a prompt or a payload,
   except the development mail link (`test/log-redaction.e2e-spec.ts`,
   `telemetry/error-serializer.spec.ts`, `apps/web/lib/logger.test.ts`).
4. Every page carries the security headers above
   (`apps/web/lib/security-headers.test.ts`).
5. Passwords and cookies follow the rules above (`auth/core/password.spec.ts`,
   `cookies.spec.ts`, `login-lockout.spec.ts`; `test/rate-limits.int-spec.ts`).
6. Every env var is declared in a schema, an `.env.example`, the registry and
   `turbo.json` `globalEnv` (ADR-007).

## Open items

- `POST /auth/register` answers `409` for an address that already has an
  account, which tells a caller the address is registered. Accepted: sign-up
  must say something, and the `auth` rate limit (30 a minute per caller)
  bounds the probing.
- No nonce-based Content-Security-Policy; revisit if the app ever renders
  untrusted HTML.
