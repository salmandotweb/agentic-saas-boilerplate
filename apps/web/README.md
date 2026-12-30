# `web` — Acme web app

Next.js 16 (App Router) · React 19 · Tailwind v4 · shadcn/ui on Base UI via
`@acme/ui` · React Query. Runs on port 3000 and talks to `apps/api` on port 4000, unless the env files name others. Read `AGENTS.md` in this directory before changing anything.

## Run it

From the repository root (dependencies are installed once, for the whole
workspace):

```bash
pnpm install
pnpm env:init   # creates apps/web/.env.local and the API's .env
pnpm db:up      # PostgreSQL, for the API
pnpm dev        # turbo runs web and api together
```

Just this app: `pnpm --filter web dev`.

## Scripts

| Script                | What it does                                                                   |
| --------------------- | ------------------------------------------------------------------------------ |
| `dev`                 | Next dev server on `NEXT_PUBLIC_SITE_URL`'s port in `.env.local` (3000)        |
| `build` / `start`     | Standalone production build, then serve it                                     |
| `lint`                | ESLint, flat config from `@acme/eslint-config/next-js`, failing on any warning |
| `typecheck`           | `tsc --noEmit`                                                                 |
| `test` / `test:watch` | Vitest + Testing Library (jsdom)                                               |
| `format`              | Prettier over `.ts`/`.tsx`                                                     |

## Layout

```
app/
  layout.tsx       root layout: fonts, metadata, providers, Toaster
  providers.tsx    "use client" — next-themes, React Query, tooltips
  (marketing)/     the public site, the docs and the legal pages, no shell
  (auth)/          one card each, no shell: sign-in/, sign-up/, verify/, reset/, invite/[token]/
  (app)/           the product; its layout is the session gate and the shell
  design-system/   the gallery, outside every group; notFound() in production
  *.test.ts(x)     the app-wide checks: route boundaries, the route table, empty states, screens
proxy.ts           the cheap check: an app route with no session cookie goes to /sign-in?next=
instrumentation.ts server errors as one JSON line, the URL through scrubUrl
components/        the shell (sidebar, top bar, switcher, palette, shortcuts) and what every page shares
features/<name>/   one folder per feature: components, hooks, server reads, fixtures for tests
hooks/             app-wide hooks — use-session.ts, the envelope for client components
content/docs/      the documentation's MDX pages
content/legal/     the Terms of Service and the Privacy Policy: outlines, drafts until published
lib/
  env.ts           the only place process.env is read
  api.ts           the only way the app talks to the API
  session.ts       server-only: GET /auth/me, requireSession(), withSession()
  routes.ts        every path the app owns — ROUTE_TABLE, the registry's route table
  roles.ts         ROLE_FLOOR and whoMay(): what each screen offers, and whom to ask
  security-headers.ts  the Content-Security-Policy and the other response headers
  query-client.ts  React Query defaults and central error handling
  logger.ts        server-only JSON logging, the same shape as the API's
```

## Conventions

- Tailwind has no config file here. The theme, the tokens and the PostCSS setup
  all live in `packages/ui`; `components.json` points `pnpm dlx shadcn@latest add` there, so
  new primitives land in the design system rather than in this app.
- `cn` comes from `@acme/ui/lib/utils` and figures from `@acme/ui/lib/format` —
  the app never keeps a second copy of either.
- The API contract — base path, headers, error codes, schemas — is imported
  from `@acme/shared`, so a rename there is a type error here.
- `NEXT_PUBLIC_*` values are inlined at build time. In Docker they are `ARG`s in
  the `builder` stage, not runtime environment variables.
- `/design-system` is the gallery of every primitive, token and state, in
  development only; its tests fail on a component or token it does not show,
  and on a colour pair below WCAG AA in either theme.
