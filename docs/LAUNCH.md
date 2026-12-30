# Launch checklist

What stands between a product that runs on your machine and one real customers
use. The runbooks carry the steps: [Railway](../deploy/railway/README.md), or
[Docker Compose](../deploy/compose/README.md) on a machine of your own. This
page lists what only you can decide or supply, in the order it bites, and says
where each thing lives and how to tell it is done.

Nothing here is checked for you except where a line says production refuses to
start without it.

## 1. It is your product

- [ ] **The brief.** `docs/BRIEF.md` says what the product is and who it is
      for. An agent reads it before every feature.
- [ ] **The tagline.** `APP_TAGLINE` in `packages/shared/src/constants/app.ts`:
      the site's metadata and every mail's footer print it.
- [ ] **The public site.** `apps/web/features/marketing/content.ts` holds the
      home page, the pricing copy, the questions and the footer. The guides are
      under `apps/web/content/docs/`.
- [ ] **Your resource leads.** The example Projects still sits in the top bar,
      onboarding, the dashboard and search until you move it:
      `.agents/skills/replace-example/SKILL.md`.
- [ ] **Plans and prices.** The limits are `PLAN_LIMITS` in
      `packages/shared/src/constants/plans.ts`. The price the pricing page
      prints is `PRO_PRICE` in `apps/web/features/marketing/content.ts`; what a
      customer is charged is the product's price in Dodo Payments. Make the
      two agree.
- [ ] **The icon and the share image.** `apps/web/app/icon.tsx`,
      `apps/web/app/apple-icon.tsx` and `apps/web/app/opengraph-image.tsx`
      draw them from the name and the brand colour. Open `/icon`,
      `/apple-icon` and `/opengraph-image` and look.

## 2. Mail reaches people

- [ ] **A sender and a support address on your domain.** `fromAddress` in
      `apps/api/src/modules/mail/mail.config.ts` and `SUPPORT_EMAIL` in
      `packages/shared/src/constants/app.ts`. Both ship on a reserved
      placeholder domain, and production on a public origin refuses to start
      until both are changed.
- [ ] **The domain is verified with Resend**, and `RESEND_API_KEY` is set.
      Production refuses to start without the key; a mail from a domain
      Resend has not verified is refused by Resend, and the worker's log
      says so.
- [ ] **You have read each mail in a real inbox**: verify your address, reset
      a password, an invitation, the welcome. The templates are in
      `packages/email/src/emails/`.

## 3. People can sign in

- [ ] **GitHub and Google sign-in**, if you want them: each needs its two
      variables and its callback URL registered with the provider
      ([OAuth sign-in](../deploy/railway/README.md#oauth-sign-in)). A provider
      with no variables shows no button.
- [ ] **A session survives a reload** on the live site. If a correct password
      lands back on the sign-in page, the cookie is not reaching the web app:
      [Origins](../deploy/railway/README.md#origins).

## 4. Money arrives

- [ ] **Billing is set up in test mode first**: two Pro products, the webhook
      and all five `DODO_PAYMENTS_*` variables
      ([Billing](../deploy/railway/README.md#billing)). With none set,
      Settings → Billing says upgrades aren't available yet.
- [ ] **One purchase, end to end.** Buy Pro in test mode: the page says it is
      finishing, then shows Pro once the webhook arrives. A plan changes only
      when the webhook says so, never when the checkout returns.
- [ ] **Then live keys**, live products and the live webhook's signing secret.

## 5. The AI features answer

Skip this section if you leave the provider keys unset: the AI and Chat
screens then say the model is not available.

- [ ] **Keys on the worker only** (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`), and
      `MODEL_PROVIDERS_CONFIGURED` naming the same providers on the API and
      the worker.
- [ ] **The models you offer** are `MODEL_CHOICES` in
      `packages/shared/src/constants/models.ts`. The default, Claude Opus 5.6,
      needs 30-day data retention on your Anthropic organisation.
- [ ] **One real generation and one chat reply that calls a tool.** No
      request from this template had met a real provider when it was
      published: `docs/architecture/10-ai-runtime.md` lists what a key still
      has to prove.
- [ ] **A cost you trust.** Compare the cost on one generation with the
      provider's invoice line. The prices are a dated table,
      `apps/api/src/modules/ai/price-book.ts`.

## 6. Terms, privacy and the repository

- [ ] **Terms and a privacy policy are written and published.** The pages are
      `/terms` and `/privacy`; their text is `apps/web/content/legal/terms.mdx`
      and `apps/web/content/legal/privacy.mdx`. Both ship as outlines marked
      `draft`: write them, take advice where the outline says to, then set
      `status` to `published` in each file. Until then nothing links to
      them and sign-up asks no one to agree to them; publishing adds the
      footer link, the sitemap entry and the line under sign-up.
- [ ] **A licence for your code**, and whether the repository is public.
      `LICENSE` is the template's own, MIT. Keep it if your product is MIT
      too. If it is not, put your licence in its place and keep the
      template's notice in a file beside it: MIT asks that the notice travel
      with copies of the code.
- [ ] **A way to report a vulnerability.** `SECURITY.md` points at GitHub's
      private reporting: turn it on under the repository's Security tab, or
      put your own contact there.
- [ ] **`main` is protected**: require the four checks CI runs (`ci`, `e2e`,
      `smoke`, `docker`) before a merge. `.github/workflows/README.md` says
      what each proves.

## 7. Production holds up

- [ ] **Deployed by the runbook, and its checks pass**:
      [Verify the deploy](../deploy/railway/README.md#verify-the-deploy).
- [ ] **Production's secrets are its own.** Nothing copied from a local env
      file: a new `APP_ENCRYPTION_KEY`, a new runtime-role password.
- [ ] **A backup you have restored once**:
      [Backups and restore](../deploy/railway/README.md#backups-and-restore).
      On Docker Compose nothing copies the database off the machine until you
      arrange it.
- [ ] **You hear about trouble before a customer tells you**: an uptime check
      on `/api/v1/health`, an alert on error-level log lines, a spending alert
      ([Before real customers](../deploy/railway/README.md#before-real-customers)).

## 8. The last look

- [ ] `pnpm verify`, `pnpm test:e2e` and `pnpm test:smoke` pass on the commit
      you deploy.
- [ ] **Be a stranger.** On the live site, with an address you have never
      used: sign up, verify, make your first item, invite a teammate at a
      second address and accept as them, upgrade, sign out, reset the
      password.
- [ ] **Look at it on a phone.** The public pages and the first screens after
      sign-in at 390, 768 and 1440px wide.
