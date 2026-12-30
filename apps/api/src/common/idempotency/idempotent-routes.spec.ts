import { readdirSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { HttpStatus, RequestMethod } from "@nestjs/common"
import {
  HTTP_CODE_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from "@nestjs/common/constants.js"

import { IdempotencyInterceptor } from "./idempotency.interceptor.js"

/**
 * Scope 10 § API, "`Idempotency-Key` honoured on every `POST` that creates
 * something" (architecture 04 § Idempotency), over every controller: a
 * `POST` answering `201` carries `@Idempotent()`, or it is named below with
 * the reason it cannot — so a new create route without a key fails here,
 * not in review. `TenantRouteCheck` holds each keyed route to a `POST` the
 * guard scopes to a Workspace, inside the tenant transaction, at boot.
 */

const MODULES = fileURLToPath(new URL("../../modules/", import.meta.url))

/** Creating routes with no key, and why (architecture 04 Open items). */
const UNKEYED: Readonly<Record<string, string>> = {
  "post /auth/register":
    "sign-up opens the scope of a Workspace that does not exist until it commits",
  "post /workspaces":
    "the Workspace it creates does not exist until it commits, so a key has none to belong to",
  "post /workspaces/:workspaceId/service-tokens":
    "its answer carries the token’s secret, shown once and never stored, so there is no answer to replay",
  "post /workspaces/:workspaceId/billing/checkout":
    "its answer is a hosted checkout the provider makes once the request’s transaction has committed, so the transaction holds no answer to store; a retry opens another checkout, nothing is charged until the owner pays on the provider’s page, and once the provider reports a subscription a new checkout is refused 409",
}

interface ServedPost {
  key: string
  status: number | undefined
  keyed: boolean
}

function controllerFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return controllerFiles(path)
    return entry.name.endsWith(".controller.ts") ? [path] : []
  })
}

function pathsOf(target: object): string[] {
  const value = Reflect.getMetadata(PATH_METADATA, target) as
    string | string[] | undefined
  return (Array.isArray(value) ? value : [value ?? ""]).map((path) =>
    path.replace(/^\/+|\/+$/g, "")
  )
}

async function servedPosts(): Promise<ServedPost[]> {
  const posts: ServedPost[] = []
  for (const file of controllerFiles(MODULES)) {
    const exports = (await import(pathToFileURL(file).href)) as Record<
      string,
      unknown
    >
    for (const controller of Object.values(exports)) {
      if (
        typeof controller !== "function" ||
        Reflect.getMetadata(PATH_METADATA, controller) === undefined
      ) {
        continue
      }
      const prototype = controller.prototype as Record<string, unknown>
      for (const name of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[name]
        if (
          typeof handler !== "function" ||
          Reflect.getMetadata(METHOD_METADATA, handler) !== RequestMethod.POST
        ) {
          continue
        }
        const interceptors = (Reflect.getMetadata(
          INTERCEPTORS_METADATA,
          handler
        ) ?? []) as unknown[]
        for (const prefix of pathsOf(controller)) {
          for (const path of pathsOf(handler)) {
            posts.push({
              key: `post /${[prefix, path].filter(Boolean).join("/")}`,
              status: Reflect.getMetadata(HTTP_CODE_METADATA, handler) as
                number | undefined,
              keyed: interceptors.includes(IdempotencyInterceptor),
            })
          }
        }
      }
    }
  }
  return posts
}

describe("every POST that creates", () => {
  let posts: ServedPost[]

  // Importing every controller loads the whole API's import graph cold, which
  // passes the default hook timeout on a busy machine.
  beforeAll(async () => {
    posts = await servedPosts()
  }, 60_000)

  it("is found, among every POST the controllers serve", () => {
    const keys = posts.map(({ key }) => key)
    expect(keys).toEqual(
      expect.arrayContaining([
        "post /workspaces/:workspaceId/members",
        "post /workspaces/:workspaceId/projects",
        ...Object.keys(UNKEYED),
      ])
    )
  })

  it("takes @Idempotent(), or is named with the reason it cannot", () => {
    const unkeyed = posts
      .filter(({ status }) => status === HttpStatus.CREATED)
      .filter(({ keyed, key }) => !keyed && !(key in UNKEYED))
      .map(({ key }) => key)
    expect(unkeyed).toEqual([])
  })

  it("names only routes that exist and answer 201 without a key", () => {
    for (const key of Object.keys(UNKEYED)) {
      const route = posts.find((post) => post.key === key)
      expect(route, key).toMatchObject({
        status: HttpStatus.CREATED,
        keyed: false,
      })
    }
  })

  it("keys the invite and the project creation the web app sends", () => {
    for (const key of [
      "post /workspaces/:workspaceId/members",
      "post /workspaces/:workspaceId/projects",
    ]) {
      expect(
        posts.find((post) => post.key === key),
        key
      ).toMatchObject({
        status: HttpStatus.CREATED,
        keyed: true,
      })
    }
  })
})
