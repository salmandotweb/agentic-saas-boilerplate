# NN · Area name

**Status:** Built | In progress | Planned · **Architecture:** NN, NN ·
**Decisions:** ADR-NNN

## Goal

What the area is for and who it serves, in two or three sentences. What a user
can do when it is done.

## Behaviour

| Feature               | What the user sees                                   | Proved by                       |
| --------------------- | ---------------------------------------------------- | ------------------------------- |
| A stable feature name | the behaviour, including its refusals and edge cases | the spec or suite that holds it |

Feature names are cited by tests and code comments: rename one only with
every citation.

## API

The routes are the registry's [API routes](../architecture/00-registry.md#api-routes)
rows; list them here with what each answers and refuses, not their floors
again.

## States

The states this area's things move through, what moves them, and whether each
state is stored or derived.

## Roles and plan gates

Who may do what — the floor and the permission the service re-checks — and
what the plan limits or leaves out, with the problem code each refusal carries.

## UI

The screens, their loading, empty, error and refused states, and anything
their copy must say.

## Tests

The suites that hold the area, and what each proves.

## Out of scope

What the area deliberately does not do, so it is a decision rather than a
surprise.
