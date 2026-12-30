import assert from "node:assert/strict"
import { test } from "node:test"

import {
  fillSecrets,
  keysOf,
  missingLines,
  statusOf,
  withMissing,
} from "./init-env.mjs"

const EXAMPLE = [
  "# The API's port.",
  "PORT=4000",
  "DATABASE_URL=postgresql://app:replace-with-runtime-password@localhost/app",
  "MODEL_PROVIDERS_CONFIGURED=",
  "# RESEND_API_KEY=re_xxxxxxxxx",
  "# APP_ENCRYPTION_KEY=k1:xxxx",
  "",
].join("\n")

test("generates the secrets a machine must not share", () => {
  const { contents, keys } = fillSecrets(EXAMPLE)
  assert.deepEqual(keys, [
    "DATABASE_URL runtime password",
    "APP_ENCRYPTION_KEY",
  ])
  assert.doesNotMatch(contents, /replace-with-runtime-password/)
  assert.match(contents, /^APP_ENCRYPTION_KEY=k1:[A-Za-z0-9+/]{43}=$/m)
  assert.notEqual(fillSecrets(EXAMPLE).contents, contents)
})

test("reads which keys a file sets, leaves empty or only shows", () => {
  assert.deepEqual(
    [...keysOf(EXAMPLE)],
    [
      ["PORT", "set"],
      ["DATABASE_URL", "set"],
      ["MODEL_PROVIDERS_CONFIGURED", "empty"],
      ["RESEND_API_KEY", "off"],
      ["APP_ENCRYPTION_KEY", "off"],
    ]
  )
  // A key set below its commented-out example is set.
  assert.equal(keysOf("# A=1\nA=2\n").get("A"), "set")
})

test("finds the keys the example gained, and only those it sets", () => {
  const existing = "PORT=4100\n# MODEL_PROVIDERS_CONFIGURED=anthropic\n"
  assert.deepEqual(missingLines(EXAMPLE, existing), [
    "DATABASE_URL=postgresql://app:replace-with-runtime-password@localhost/app",
  ])
  assert.deepEqual(missingLines(EXAMPLE, fillSecrets(EXAMPLE).contents), [])
})

test("appends a new key without touching a line that is there", () => {
  const existing = "PORT=4100\nRESEND_API_KEY=re_live_secret"
  const { contents, keys } = withMissing(
    `${EXAMPLE}FEATURE_URL=http://x\n`,
    existing
  )
  assert.deepEqual(keys, [
    "DATABASE_URL",
    "MODEL_PROVIDERS_CONFIGURED",
    "FEATURE_URL",
  ])
  assert.ok(contents.startsWith(`${existing}\n\n# Added by`))
  assert.match(contents, /^FEATURE_URL=http:\/\/x$/m)
  // The appended database URL gets a password of its own, like a new file's.
  assert.doesNotMatch(contents, /replace-with-runtime-password/)
  assert.equal(contents.match(/^PORT=/gm).length, 1)

  const same = withMissing(EXAMPLE, contents)
  assert.deepEqual(same.keys, [])
  assert.equal(same.contents, contents)
})

test("reports each key's state and never a value", () => {
  const existing =
    "PORT=4100\nMODEL_PROVIDERS_CONFIGURED=\nEXTRA=secret-value\n"
  const rows = statusOf(EXAMPLE, existing)
  assert.deepEqual(rows, [
    { key: "PORT", state: "set" },
    { key: "DATABASE_URL", state: "missing" },
    { key: "MODEL_PROVIDERS_CONFIGURED", state: "empty" },
    { key: "RESEND_API_KEY", state: "off (optional)" },
    { key: "APP_ENCRYPTION_KEY", state: "off (optional)" },
    { key: "EXTRA", state: "set, not in example" },
  ])
  assert.doesNotMatch(JSON.stringify(rows), /4100|secret-value/)
  assert.equal(statusOf(EXAMPLE, null)[0].state, "missing")
})
