# 09 · Marketing and docs

**Status:** Built · **Architecture:** 05, 04 · **Decisions:** ADR-008

## Goal

The public face of the product: a landing page that says what it does, a
pricing page that states each plan from the same tables the API enforces, and
documentation — concepts, a quickstart, a guide to the API and a reference
generated from the API itself. All of it is written to be replaced: the words
live in one file, and nothing on it claims what the product does not do. The
Terms of Service and the Privacy Policy have their pages, their links and
their place in sign-up already, and ship as drafts that nothing links to and
nobody is asked to agree to: at launch the only thing left to do is write the
text and publish it.

## Behaviour

| Feature                    | What the visitor sees                                                                                                                                                                                                        | Proved by                         |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| The landing page           | `/`: a hero with the product's line and one brand-coloured call to action (sign up), the features the template has, and a closing call to action                                                                             | `app/(marketing)/page.test.tsx`   |
| Pricing                    | `/pricing`: Free, Pro and Enterprise side by side, each plan's limits and features read from `PLAN_LIMITS` and `PLAN_FEATURES`, never restated; Pro's price says what it is per (a workspace, a month) and what a year costs | `pricing-table.test.tsx`          |
| Documentation              | `/docs`: an index, a quickstart, one page per concept (Workspace, Plan, Member, Project, AI generation, AI chat, Audit log, Service token), and "Use the API", in reading order with a link to the next page                 | `docs-page.test.tsx`              |
| The API reference          | `/docs/api`: every endpoint with its inputs, responses and problem codes, rendered from `apps/api/openapi.json`, so it cannot drift from the API                                                                             | `api-reference.test.tsx`          |
| The legal pages            | `/terms` and `/privacy`: one article each, with the day it last changed under the title. Once published, a page is linked from the footer of every public page and named in the line on the auth cards (scope 01)            | `legal-pages.published.test.tsx`  |
| A draft legal page         | A page whose file says `draft` still opens at its address, with one notice above its title, and is not indexed, listed in the sitemap, linked from the footer or named on the auth cards; `published` reverses each          | `legal-pages.draft.test.tsx`      |
| The header and footer      | "Sign in" and "Start free" on every public page, a menu on a phone; the header reads no session, and a signed-in visitor who follows "Sign in" is sent straight on (scope 01)                                                | `marketing-menu.test.tsx`         |
| Search engines             | A sitemap of the public pages and the docs, and a `robots.txt`; app pages are not listed, and a legal page is listed only once published                                                                                     | `app/sitemap.ts`, `app/robots.ts` |
| The icon and a shared link | The mark on its ink tile in the browser tab and on a phone's home screen; a link shared elsewhere shows the mark, the product's name and its tagline                                                                         | `app/brand-images.test.tsx`       |

## Content

- **The words** are `apps/web/features/marketing/content.ts`: the header, the
  hero, the features, the pricing page's copy and the footer. The components
  beside it are layout only. A new product edits this file first.
- **Say only what the product does today**: no invented figures, customers,
  logos or quotes.
- **The plan facts are not copy**: `features/marketing/plans.ts` reads the
  limits and features from the shared tables, so a limit changed in
  `packages/shared` changes the page with it. The marketing folder is one of
  the two places in `apps/web` allowed to import the plan tables; it names
  plans and decides nothing.
- **Prices are copy**: `planCopy` and `proIntervalCopy` in `content.ts` show
  Pro at $29 a month or $290 a year, for display only; what is charged is the
  Dodo product's price, which the checkout shows before the owner pays. Change
  both together.
- **The docs** are MDX under `apps/web/content/docs/`, listed in reading order
  by `DOC_PAGES` (`features/docs/content.ts`); a page is a row there plus, unless
  it is drawn from code like the API reference, an MDX file at its slug. Links
  between pages go through `docsPath()` and the app's route builders.
- **The Terms and the Privacy Policy** are `apps/web/content/legal/terms.mdx`
  and `privacy.mdx`, rendered in the docs' typography. Each ships as an
  outline, not legal text: the sections such a document needs, each with a
  sentence or two on what to write and what the product does today (what an
  account holds, the three cookies, who the product sends data to, what
  deleting an account removes and keeps). Warranties and liability, governing
  law, refunds, where data is stored, a reader's rights and a minimum age are
  named and left open: the builder decides them with legal advice. No clause
  is copied from another company's documents.
- **Publishing a legal page** is two lines at the top of its file:
  `status`, `"draft"` or `"published"`, and `lastUpdated`, the day the text
  last changed as `YYYY-MM-DD`. Any other value stops the build with the
  file's name (`features/legal/documents.ts`), so a typo can neither
  publish a draft nor hide a published page. The page's title, description
  and draft notice are `LEGAL_PAGES` (`features/legal/content.ts`).
- **`status` is the one switch** for everything a visitor meets. Each page
  answers for itself: publish one and the footer links it and the auth cards
  name it, while the other stays a draft that neither mentions. The server
  reads the published pages (`publishedLegalLinks()`) and hands the footer
  and the cards a list of names and addresses; no browser bundle loads the
  legal files.
- **Publishing the outline itself fails a test.** Each outline opens with a
  sentence that starts "This page is an outline", and its file says so in a
  comment. `documents.test.tsx` reads each file as text and fails, saying
  what to do, while a file is `"published"` and still has that sentence:
  replace the outline, delete the sentence, then publish.
- The product's name, tagline and support address are `APP_NAME`,
  `APP_TAGLINE` and `SUPPORT_EMAIL` (`@acme/shared/constants/app`), which
  `pnpm init:project` renames.

## API

None of its own. The pages are Server Components with no session; the API
reference reads the committed OpenAPI document at build time
(architecture 04 § OpenAPI).

## States

Static: the marketing pages, the docs and the legal pages render on the server
with no data to wait on. A legal page has two states, draft and published,
set by its file and fixed at build; the footer has its legal links or, with
no page published, none. An address that matches no page gets the
site's 404 with the header and footer around it, offering the docs and home
(`app/not-found.tsx`). That
includes a mistyped docs address: the docs' pages are fixed at build, so Next
answers an unknown one above every layout. A page of the site that calls
`notFound()` draws the same 404 inside the layout
(`(marketing)/not-found.tsx`).

## Roles and plan gates

Public; no role or plan applies. On the pricing page, Free's "Start free" leads
to sign-up, Pro's "Start with Pro" to sign-up and then the billing page, where
the owner checks out (scope 06), and Enterprise's "Contact us" to the support
address.

## UI

- **One brand-coloured action per screen**: on the landing page, the hero's
  `cta-highlight`; on pricing, the featured plan's button. The header's
  "Start free" stays ink `cta`, since it is on screen over both. Two
  brand-coloured actions on one screen is a defect
  (`app/(marketing)/page.test.tsx`, `app/screens.test.ts`).
- The marketing pages keep the browser's own theme preference; they never read
  the session.
- The footer carries the support address and, beside the copyright, each
  legal page that is published. A draft is not linked, and with none
  published the bar is the copyright and the support address alone.
- A draft's notice is one sentence in the reader's words on the warning tint,
  above the title.
- The same copy rules as the app: one-line headings, descriptions of at most
  two lines, checked at 390, 768 and 1440px (scope 10 § Copy).

## Tests

`app/(marketing)/page.test.tsx`, `features/marketing/components/pricing-table.test.tsx`,
`components/marketing-menu.test.tsx`, `features/docs/docs-page.test.tsx`,
`features/docs/api-reference.test.tsx`, `app/screens.test.ts` over the
marketing pair, and for the legal pages `features/legal/legal-page.test.tsx`
(the view in both states), `features/legal/documents.test.tsx` (what a file
may say, the files as they stand, an outline that is published, and that
only the server reads the files), `features/legal/legal-pages.draft.test.tsx`,
`legal-pages.published.test.tsx` and `legal-pages.one-published.test.tsx`
(each page, its metadata, the sitemap, the footer and what the auth cards are
handed, in each state) and `components/marketing-footer.test.tsx`.

## Out of scope

A blog, a changelog, customer stories, a contact form, localised pages, and a
CMS: the content is code, reviewed like code. Also out of scope: the legal
text itself, a record of which version of the terms an account agreed to, a
cookie banner (the product sets only the cookies that signing in needs) and a
data processing agreement.
