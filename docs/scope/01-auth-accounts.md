# 01 · Auth and accounts

**Status:** Built · **Architecture:** 02, 05, 07 · **Decisions:** ADR-005,
ADR-007

## Goal

A person can create an account, sign in with a password or with GitHub or
Google, confirm their address, recover a forgotten password, see and end their
sessions, change their profile and preferences, and delete the account — with
every credential handled as architecture 07 requires and nothing revealing
which addresses have accounts beyond what sign-up must say.

## Behaviour

| Feature                       | What the user sees                                                                                                                                                                                                                                                                                                  | Proved by                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Sign-up and a first Workspace | Name, email and password create the account, a Workspace named "Ada's workspace" with them as owner, and a signed-in session, in one step; the address is unconfirmed until its link is used                                                                                                                        | `test/auth.e2e-spec.ts`, `test/onboarding.e2e-spec.ts`                                    |
| Sign-in and sign-out          | Email and password sign in; a wrong password and an unknown address get the same "Email or password is incorrect"; signing out ends this browser's session                                                                                                                                                          | `test/auth.e2e-spec.ts`, `test/sign-in.int-spec.ts`                                       |
| Email verification            | A link valid for 24 hours confirms the address and sends a welcome mail once; a new link can be requested from the shell's notice; a spent or expired link says so and offers a new one                                                                                                                             | `test/auth.e2e-spec.ts`, `verify-email*.test.tsx`                                         |
| Password reset                | Asking for a reset always answers "check your email"; the link works for one hour and once; setting a new password signs out every browser and signs this one in                                                                                                                                                    | `test/auth.e2e-spec.ts`, `reset-password.test.tsx`                                        |
| OAuth sign-in and linking     | "Continue with GitHub / Google" appears only when configured; a new provider account creates a verified account, a known one signs in, and a verified matching address is linked; an unverified matching address must sign in with its password and link from account security                                      | `test/oauth-and-tokens.e2e-spec.ts`, `oauth.spec.ts`                                      |
| Sessions                      | Account security lists every signed-in browser (device and browser, where from, last active, this one marked); ending one signs that browser out; "Sign out everywhere" ends all, this one included                                                                                                                 | `test/sessions.e2e-spec.ts`, `test/session.e2e-spec.ts`, `sessions-list.test.tsx`         |
| Account settings and deletion | Profile: name, avatar (an `https:` image address), time zone, theme. Security: password change (needs the current password; ends every other session), linked sign-in methods (the last cannot be removed), sessions, and deleting the account — refused while it owns a Workspace, confirmed by typing the address | `test/account.e2e-spec.ts`, `test/account-deletion.int-spec.ts`, `account-forms.test.tsx` |
| Preferences                   | Theme (system, light, dark), time zone (IANA; empty means the browser's), sidebar state, last Workspace and onboarding dismissal follow the account to every browser                                                                                                                                                | `test/session.e2e-spec.ts`, `hooks/use-session.test.tsx`                                  |

## API

The account's routes are the registry's `/auth/*` rows
([API routes](../architecture/00-registry.md#api-routes)):

| Route                                                              | Answers                                                                                                                                   |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/register`                                              | `201`, the account and its session's expiry; sets the cookie. `409` if the address has an account; `422` with the password rule it breaks |
| `POST /auth/login`                                                 | `200` and the cookie; `401` for a wrong password or an unknown address alike; `429` when locked out                                       |
| `POST /auth/logout`                                                | `204`; clears the cookie                                                                                                                  |
| `POST /auth/verify`, `…/verify/resend`                             | `204` on a live token (`404` on a dead one); `202` for a resend                                                                           |
| `POST /auth/reset`, `…/reset/confirm`                              | `202` whatever the address; `200` and a new session on a live token (`404` on a dead one)                                                 |
| `GET`, `PATCH`, `DELETE /auth/me`                                  | the session envelope; the updated account; `204` after deletion (`409` while it owns a Workspace)                                         |
| `PATCH /auth/me/preferences`                                       | the whole preferences object after the write                                                                                              |
| `GET`, `DELETE /auth/sessions`, `DELETE /auth/sessions/:sessionId` | the live sessions, a cursor page; `204`; `404` for a session that is not the caller's                                                     |
| `GET /auth/identities`, `DELETE …/:identityId`                     | the linked accounts; `204`, or `409` for the last way to sign in                                                                          |
| `GET /auth/oauth/providers`, `/auth/oauth/:provider`, `…/callback` | which providers are configured; the redirect to the provider; the return                                                                  |

`GET /auth/me` is the session envelope — the User, the preferences, and every
Workspace with its role, plan, limits and features (architecture 02 § Sign-up
creates a home).

## States

| Thing        | States                                                             | Stored as                                     |
| ------------ | ------------------------------------------------------------------ | --------------------------------------------- |
| Account      | unconfirmed → confirmed; deleted (scrubbed, kept)                  | `email_verified_at`, `deleted_at`             |
| Session      | live → ended (signed out, revoked, evicted past twenty) or expired | `revoked_at`, `expires_at` (sliding, 30 days) |
| Emailed link | issued → spent, or expired                                         | `consumed_at`, `expires_at`                   |

## Roles and plan gates

The account's routes act on the caller's own account and need no role; they
are the same on every plan. An unconfirmed account may do everything its role
allows except send invitations: `403 email_unverified` (scope 02).

## Rate limiting and lockout

- Every public `/auth/*` route shares a limit of 30 requests a minute per
  caller's address; past it `429` with `Retry-After`.
- Failed sign-ins are counted per email address: after 10 in 15 minutes,
  sign-in answers `429` — "Too many failed sign-ins for this address. Try again
  in N minutes." — whatever the password, for an address with an account and
  without one alike, until the oldest failure leaves the window. A wrong
  current password on a password change counts the same.
- The web says a `429` in place on the form, not in a toast.

## Web auth boundary

- An app page requested without a session goes to `/sign-in?next=<path>`, and
  after signing in the visitor lands on `next`, or `/dashboard`; `next` is
  only ever a path on this site.
- `/sign-in` and `/sign-up` send a visitor who is already signed in straight
  on; `/verify`, `/reset` and `/invite/:token` work signed in or out.
- Signing out everywhere, or deleting the account, lands on sign-in with one
  line saying why (`?left=everywhere`, `?left=deleted`).
- A session that ends while its visitor works — it ran out, or was signed out
  from another browser — lands on sign-in with `next` and one line:
  "Your session ended. Sign in to pick up where you left off."
  (`?left=ended`), said only to a browser still holding that session's cookie.
- A confirmation link opened while signed out that turns out dead leads, after
  sign-in, to a card that offers a new link rather than the dead one.

## Account settings

`/account` (Profile) and `/account/security` (Security), each a tab of the
account's page:

- **Profile** — name, avatar address, time zone and theme, each saved on its
  own, with its rule under the field.
- **Security** — change the password (the current one, then the new one with
  its rules shown before the first submit; the link under the field, "Forgot
  it, or never set one? Reset by email", is how an account that signed up with
  GitHub or Google sets its first); linked sign-in methods, each
  linkable or removable, the last refused; the sessions list; and a danger
  zone to delete the account, which says what is erased (the address, the
  avatar, the password, every session and linked account, and the saved
  preferences) and what stays (the name on the work the account did), and
  asks for the address typed out.

## UI

- The auth pages are one centred card each, with the product's name, one job
  per card and the field rules stated before the first submit.
- Error copy says what happened and what to do: "Email or password is
  incorrect.", "This link has expired or was already used." with a way to get
  a new one.
- Every form keeps what was typed when a request fails.
- A card that can make an account names the published legal pages in one
  line under its form: "By continuing, you agree to the Terms of Service and
  Privacy Policy.", each linked to its page (scope 09) in a new tab. That is
  the sign-up card, reached directly or from an invitation, where the one
  line covers the GitHub and Google buttons above the form; and the sign-in
  card while it shows a GitHub or Google button, since a provider makes an
  account for someone new. A draft is never named: with one page published
  the line names that one, and with none there is no line. Sign-in without a
  provider button has none, and neither has the invitation's own card, which
  makes no account.

## Tests

- API: `test/auth.e2e-spec.ts`, `test/sign-in.int-spec.ts` (the lockout and
  the credential hold under concurrency), `test/session.e2e-spec.ts`,
  `test/sessions.e2e-spec.ts`, `test/account.e2e-spec.ts`,
  `test/account-deletion.int-spec.ts`, `test/oauth-and-tokens.e2e-spec.ts`,
  `test/rate-limits.int-spec.ts`; the pure rules in `auth/core/*.spec.ts`
  (password, lockout, cookies, session and auth tokens, OAuth, account).
- Web: the auth forms' tests in `features/auth/components/` (with
  `legal-consent.test.tsx` for the line and `sign-in.test.tsx` for where it
  shows), the account's in `features/account/`, `features/auth/hooks/use-sign-in.test.tsx` (where each
  way in and out lands), `proxy.test.ts`, `lib/session.test.ts`.
- Logs: `test/log-redaction.e2e-spec.ts` drives sign-up, verification and a
  reset and fails on any credential in a line.

## Out of scope

Changing the email address, magic links, two-factor authentication, passkeys,
SSO and SAML, and impersonation by support staff.
