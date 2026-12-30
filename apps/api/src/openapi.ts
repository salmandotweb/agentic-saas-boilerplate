// Writes apps/api/openapi.json from the application's decorators.
// `pnpm --filter api openapi` regenerates it; `--check` fails when the
// committed file is stale. The app is created but never listens, and it is
// built with no database behind it (`withoutDatabase`), so the command runs
// where there is no PostgreSQL: CI's `ci` job, a fresh clone.
import { readFile, writeFile } from "node:fs/promises"
import { resolve } from "node:path"

import type { LoggerService } from "@nestjs/common"
import { Test } from "@nestjs/testing"
import { format, resolveConfig } from "prettier"

import { AppModule } from "./app.module.js"
import { configureApp } from "./app.setup.js"
import { withoutDatabase } from "./database/without-database.js"
import { buildOpenApiDocument } from "./swagger.js"

/** The queues find no database either, and say so; this command reports its own result. */
const SILENT: LoggerService = { log() {}, error() {}, warn() {} }

/** Deep key sort, so an unrelated decorator change produces no diff. */
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])])
    )
  }
  return value
}

async function main() {
  const check = process.argv.includes("--check")
  const target = resolve(process.cwd(), "openapi.json")

  const fixture = await withoutDatabase(
    Test.createTestingModule({ imports: [AppModule] })
  )
    .setLogger(SILENT)
    .compile()
  const app = configureApp(fixture.createNestApplication({ logger: false }))
  const document = buildOpenApiDocument(app)
  const json = await format(JSON.stringify(sortKeys(document)), {
    ...(await resolveConfig(target)),
    parser: "json",
  })
  await app.close()

  if (check) {
    const current = await readFile(target, "utf8").catch(() => "")
    if (current !== json) {
      console.error(
        "openapi.json is out of date. Run `pnpm --filter api openapi` and commit the result."
      )
      process.exit(1)
    }
    console.log("openapi.json is up to date")
    return
  }
  await writeFile(target, json, "utf8")
  console.log(`wrote ${target}`)
}

await main()
