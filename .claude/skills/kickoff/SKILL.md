---
name: kickoff
description: Turn a product idea into this repository's first working feature. Use right after cloning, or when the user describes what they want to build and docs/BRIEF.md is still blank.
---

# Kickoff: from an idea to the first feature

Work through these in order. Ask the user only what a step cannot be done
without, three questions at most in total.

1. **Set the project up**, unless it already carries the product's name
   (`APP_NAME` in `packages/shared/src/constants/app.ts`) and
   `apps/web/.env.local` exists:
   `node scripts/bootstrap.mjs --name "<Product>"`. It installs, renames the
   template, writes the env files, picks free ports, starts PostgreSQL,
   migrates and seeds, then prints the addresses. It is safe to repeat: when
   unsure, run it. Ask for the product name if the user has not given one;
   `--keep-name` runs the template as it is. It needs Docker running: when
   it says Docker is not, ask the user to start it. Only where there is no
   Docker at all (a cloud agent's machine) add `--skip-db`, and say that
   nothing which needs PostgreSQL has run. Never point an env file at
   another database yourself: agents do not edit env files.
2. **Write the brief.** Fill in `docs/BRIEF.md` from the idea: the product,
   who uses it, what a Workspace owns, the first feature, what a model does,
   and what is left out. Set its status to the date. Read `docs/PROJECT.md`
   first if you have not: it holds the domain and the two guarantees. If
   customers take payments through the product (invoices, bookings,
   payouts), ask which payment provider and whose account before building:
   that is a module of its own, never `modules/billing`, which is this
   product's own plans.
3. **Name the things a Workspace owns.** One to three resources, singular,
   in the customer's words. For each one:
   `pnpm gen:resource --name "<singular>" --prefix <letters>`, then
   `pnpm db:migrate`. Choose the id prefix now (`note` for a meeting note):
   it starts every id the API returns, and the default is only the name's
   first four letters. Use the `new-resource` skill for what comes after,
   and the `replace-example` skill to put yours where the example Projects
   sits: the top bar's action, onboarding, the dashboard and search.
4. **Write the first feature's scope file** from `docs/scope/_template.md`:
   behaviour, roles, states, the screens and what is out of scope.
5. **Build it**, data first: columns, the shared schema, the DTO, the
   service's rules, then the screens `gen:resource` wrote under
   `apps/web/features/<names>/`, with `apps/web/features/projects/` as the
   model for what a full one carries. Follow the root `AGENTS.md`
   and the one in the app you are editing.
6. **Check it**: `pnpm verify:fast` as you go; `pnpm verify` and
   `pnpm test:e2e` before you call it done.

Two rules outrank everything else: every tenant query runs in its
Workspace's scope, and the audit log is only ever appended to.
