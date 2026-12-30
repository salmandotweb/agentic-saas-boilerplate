# @acme/email

The transactional mail: every template the product sends, drawn with
[React Email](https://react.email), and the renderer the API's mail worker
sends them through. It turns a template's name and props into a subject, an
HTML part, a plain-text part and the one link the mail exists to deliver.

Nothing here sends mail or reads configuration. The API queues a `send-mail`
job carrying the template's name and its props (never rendered HTML), and the
worker's transport renders it at delivery: `ResendTransport` posts both parts
to Resend, and `LogTransport`, without `RESEND_API_KEY`, logs the link in
development (`apps/api/src/modules/mail/`).

## Entrypoints

| Import                  | What is in it                                                                   |
| ----------------------- | ------------------------------------------------------------------------------- |
| `@acme/email`           | `render`, `EmailPropsError`, and the registry below                             |
| `@acme/email/templates` | the registry alone: `TEMPLATE_NAMES`, `TemplateName`, `TemplateProps`, subjects |

`templates` holds no React, so the API's HTTP process names and type-checks a
mail (`MailService.send`) without loading the renderer; only the worker
imports `@acme/email` itself.

```ts
import { render } from "@acme/email"

const mail = await render(
  "verify-email",
  { name: "Ada", token },
  { appUrl: "https://app.example.com" } // APP_URL
)
// { subject, html, text, link }
```

A subject is written from the props: an invitation's names who sent it and
the workspace it is to.

`render` parses the props against the template first: a job written by an
older deploy may not fit, and `EmailPropsError` names the fields that do not,
never their values (a value may be a token or an address). The worker treats
it as permanent and stops the job.

## Layout

```
src/
  templates.ts   the registry: names, prop schemas, subjects, links (no React)
  render.tsx     render(): props → view → HTML, and the text part from the HTML
  theme.ts       BRAND, the neutral palette, the font stacks
  wording.ts     how a mail says a day and a length of time
  components/    layout.tsx (the frame, Paragraph, Note), action.tsx (the button)
  emails/        one file per template; the preview server reads this folder
```

## The look

Neutral ink on a white card, a neutral edge and hard 2px corners — the light
theme of `packages/ui/src/styles/globals.css` — with the brand colour on one
element only: the button of the one thing a mail asks for (`Action`). Email
clients read neither CSS variables nor a stylesheet, so the colours are
written out in `src/theme.ts` and applied as inline styles; that file is the
only place in this package a colour is spelled, and components take theirs
from it.

`BRAND` sits on a line of its own, which `pnpm init:project` rewrites with the
light theme's brand shade when it sets the brand in `globals.css`. The
button's text colour follows from it (`foregroundOn`), so any brand reads.

Type falls back to system stacks: a mail cannot rely on the web app's
vendored fonts.

## Adding a template

1. **Register it** in `src/templates.ts`: its props schema in `PROPS`, its
   subject in `SUBJECTS` (a function of the parsed props; name the product,
   with no article before it) and its link in `LINKS`. The maps are typed by
   `TemplateName`, so a missing entry fails the build. A prop added to a
   template already in use is optional, and its mail reads without it: a job
   queued before the deploy carries none.
2. **Draw it** in `src/emails/<name>.tsx` with `Layout`, `Paragraph`,
   `Action` for its one link and `Note` for the quieter line. Give the
   component `PreviewProps` and a default export: the preview server renders
   it with them.
3. **Wire it** in `VIEWS` in `src/render.tsx`, from parsed props and the link
   to the component.
4. **Test it**: add its props, subject, link and heading to the maps in
   `src/render.test.ts`; the cases run over every template.
5. **Send it** from the API with `MailService.send({ to, template, props })`,
   after `pnpm --filter @acme/email build`.

The plain-text part is drawn from the HTML, so write each sentence once. Mark
anything that only makes sense in HTML with `data-skip-in-text`, as the
button's written-out fallback link is.

A link that stops working says for how long it works, from the number the
producer's config holds (`expiresInDays`, `expiresInHours`), and a moment is
shown as its day in UTC (`utcDay` in `src/wording.ts`, "2 October"): a mail
does not know its reader's time zone, so the length is the exact part. The
footer every mail shares carries the support address (`SUPPORT_EMAIL`).

## Preview

```
pnpm --filter @acme/email preview    # http://localhost:3001
```

The React Email dev server, over `src/emails/`, reloading on save. It needs
`@react-email/ui` at exactly the version of `react-email`, so the two are
pinned together in `package.json`; bump them as a pair.

## Build and test

Plain `tsc` to `dist/`, one file per source; the `exports` map points only at
`dist/`, so the API sees a change after a rebuild. Turborepo builds this
package before the API (`build.dependsOn: ["^build"]`), and
`pnpm --filter @acme/email dev` keeps `dist/` current with `tsc --watch`.

```
pnpm --filter @acme/email build      # tsc -p tsconfig.build.json
pnpm --filter @acme/email test       # vitest run
pnpm --filter @acme/email typecheck  # tsc --noEmit
pnpm --filter @acme/email lint       # eslint --max-warnings 0
```
