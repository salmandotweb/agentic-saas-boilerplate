# Acme — scope

What the template does, area by area, from the side of the people who use it.
**How** it is built is [`docs/architecture`](../architecture/README.md); every
name is in [the registry](../architecture/00-registry.md); why the template
exists is [`docs/PROJECT.md`](../PROJECT.md).

## What a scope file is

One file per feature area, each with the same sections, so a reader knows where
to look:

| Section              | Says                                                                           |
| -------------------- | ------------------------------------------------------------------------------ |
| Goal                 | what the area is for, in two or three sentences                                |
| Behaviour            | each feature by name, what a user sees it do, and the test that proves it      |
| API                  | the routes, linked to the registry rather than restated, and what each answers |
| States               | the states the area's things move through, and what moves them                 |
| Roles and plan gates | who may do what (the floors), and what the plan limits or leaves out           |
| UI                   | the screens, their states and the rules their copy follows                     |
| Tests                | the suites that hold the area                                                  |
| Out of scope         | what the area deliberately does not do                                         |

A feature's name in its Behaviour table is stable: tests and code comments
cite it ("scope 02, _Invitations: send, accept, resend, revoke, expiry,
seats_"), and so do the architecture files. A section heading is cited the same
way ("scope 01 § Rate limiting and lockout"), so keep headings stable too.
Copy [`_template.md`](_template.md) for a new area.

## Who it is for

| Person                       | Needs                                                                      |
| ---------------------------- | -------------------------------------------------------------------------- |
| The owner                    | Sign up, set the team up, pay, and stay in control of who can do what      |
| An admin                     | Invite and manage people, see what happened, issue API tokens              |
| A member                     | Do the work: create and edit Projects, ask the AI                          |
| A viewer                     | See everything, change nothing                                             |
| A script or integration      | Read and write Projects with a scoped, revocable token                     |
| The developer building on it | A resource to copy, rules that hold themselves, and the definition of done |

## Feature areas

| #   | Area                                                   | Summary                                                                                         | Status |
| --- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------ |
| 01  | [Auth and accounts](01-auth-accounts.md)               | Sign-up, sign-in, OAuth, verification, reset, sessions, account settings and deletion           | Built  |
| 02  | [Workspaces and members](02-workspaces-members.md)     | The tenant, the four roles, invitations, ownership transfer, the danger zone                    | Built  |
| 03  | [Projects](03-projects.md)                             | The example resource: list, create, edit, archive, restore, delete                              | Built  |
| 04  | [Audit log](04-audit-log.md)                           | Who did what, append-only, filterable                                                           | Built  |
| 05  | [Service tokens](05-service-tokens.md)                 | A Workspace's scoped, revocable API keys                                                        | Built  |
| 06  | [Billing and plans](06-billing-plans.md)               | Free, Pro, Enterprise; limits and features; Dodo checkout and portal                            | Built  |
| 07  | [AI generations](07-ai-generations.md)                 | A prompt answered by a model, in the worker                                                     | Built  |
| 08  | [App shell and onboarding](08-app-shell-onboarding.md) | The shell, switcher, palette, shortcuts, themes, onboarding, loading and error states           | Built  |
| 09  | [Marketing and docs](09-marketing-docs.md)             | Landing page, pricing, docs, the generated API reference, the Terms and the Privacy Policy      | Built  |
| 10  | [Cross-cutting](10-cross-cutting.md)                   | Isolation, idempotency, rate limits, logging, accessibility, formatting, the definition of done | Built  |
| 11  | [AI chat](11-ai-chat.md)                               | Conversations with a model: streamed replies, tools, stop and retry                             | Built  |

## What each plan includes

The numbers are `PLAN_LIMITS` and `PLAN_FEATURES`
(`packages/shared/src/constants/plans.ts`); scope 06 is how they are enforced.

|                                    | Free    | Pro                         | Enterprise  |
| ---------------------------------- | ------- | --------------------------- | ----------- |
| Seats (members + open invitations) | 3       | unlimited                   | unlimited   |
| Active projects                    | 3       | unlimited                   | unlimited   |
| AI generations a month             | 50      | 2,000                       | unlimited   |
| Chat messages a month              | 100     | 5,000                       | unlimited   |
| Audit log                          | —       | yes                         | yes         |
| Service tokens                     | —       | yes                         | yes         |
| How to get it                      | sign up | checkout, monthly or yearly | by contract |

Everything else — roles, invitations, Projects, the shell, the API — is on
every plan, and the audit log is written on every plan even where it cannot be
read.

## Definition of done

A feature is done when it meets **every** item of
[the definition of done](10-cross-cutting.md#definition-of-done-per-feature)
in scope 10: its tests, its loading, empty and error states, its role floors,
the registry and the documents updated, its copy checked in the rendered
layout, and its states shown in the `/design-system` gallery. The root
`AGENTS.md` links the same list.

## Changing scope

A new feature is a row in its area's Behaviour table with the test that will
prove it, and any new name goes into the registry first. A new area is a new
file from the template and a row above. When a scope file and the code
disagree, one of them is wrong: fix it in the same change.
