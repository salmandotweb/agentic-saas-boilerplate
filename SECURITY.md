# Security

## Reporting a vulnerability

Please report a security problem privately, not in a public issue or pull
request: on this repository's **Security** tab, choose **Report a
vulnerability**. That opens a private advisory only the maintainers can read.

Say what you found, how to reproduce it and what an attacker could do with
it. You will get an answer once the report has been read, and credit in the
fix if you would like it.

## What counts most

The code base exists to protect two guarantees, and a way around either is
the most serious report there is:

- **Tenant isolation.** One Workspace reading or changing another's rows, by
  any route, token or job.
- **The audit log.** An audit event changed or removed, or a change that
  should have written one and did not.

Also in scope: signing in as someone else, a session or a service token that
outlives its revocation, a secret or an email address in a log line or an
audit payload, and a request the API makes to an address it should refuse.

## Supported versions

Fixes land on `main`. A project started from this template carries its own
copy of the code: take a fix by applying the change from `main`.
