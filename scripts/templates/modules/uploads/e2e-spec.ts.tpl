import { randomUUID } from "node:crypto"

import {
  HttpException,
  type INestApplication,
  NotFoundException,
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import type { AuditEvent } from "@acme/shared/constants/enums"
import { PLAN_LIMITS } from "@acme/shared/constants/plans"
import {
  cursorPageSchema,
  envelopeSchema,
  sessionEnvelopeSchema,
  type StartedUpload,
  startedUploadSchema,
  UPLOAD_MAX_BYTES,
  uploadDownloadSchema,
  uploadSchema,
} from "@acme/shared/schemas"
import { uuidToId } from "@acme/shared/types/ids"
import { and, eq } from "drizzle-orm"
import request from "supertest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { apiConfig } from "../src/common/api.config.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import {
  OutboundHttp,
  OutboundHttpError,
  type OutboundRequest,
  type OutboundResponse,
} from "../src/common/http/outbound-http.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import { TenantScopes } from "../src/common/tenant/tenant-scopes.js"
import type { WorkspaceContext } from "../src/common/tenant/workspace-context.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import type { MemberRole } from "../src/database/schema/enums.js"
import {
  auditEvents,
  members,
  uploads,
} from "../src/database/schema/index.js"
import { StorageClient } from "../src/modules/uploads/storage.client.js"
import { UploadsService } from "../src/modules/uploads/uploads.service.js"
import { aServiceTokenIn, onPlan, uuidOf, verifyEmail } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"
import { listening } from "./setup/listening.js"

/**
 * Uploads over HTTP against the real PostgreSQL from `DATABASE_URL`, with
 * the storage bucket stubbed at the one way out of the process
 * (`OutboundHttp`): starting an upload and its signed target, the confirm
 * step, the short-lived download, deleting, the plan's storage limit, the
 * role floors, the audit events, what a deployment with no bucket answers,
 * and the first guarantee — another Workspace's upload answers `404` on
 * every route, never `403`, never its content and never a call to storage,
 * at the guard and again below it, in the service a scope reaches.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"
const MB = 1024 * 1024

const STORAGE: Partial<Env> = {
  STORAGE_ENDPOINT: "https://storage.example.com",
  STORAGE_REGION: "auto",
  STORAGE_BUCKET: "files",
  STORAGE_ACCESS_KEY_ID: "e2e-access-key",
  STORAGE_SECRET_ACCESS_KEY: "e2e-secret-key",
}

/** Whether the client sees the five variables, and whether storage answers. */
const storage = { configured: true, down: false }

/** The deployment's config, with the five variables as `storage` says. */
function withStorage(
  config: ConfigService<Env, true>
): ConfigService<Env, true> {
  return {
    get: (key: keyof Env, options?: unknown) =>
      key in STORAGE
        ? storage.configured
          ? STORAGE[key]
          : undefined
        : (config.get as (key: string, options?: unknown) => unknown)(
            key,
            options
          ),
  } as unknown as ConfigService<Env, true>
}

/** The bucket: each object's path and its size. */
const bucket = new Map<string, number>()

function answer(
  status: number,
  headers: Record<string, string>
): OutboundResponse {
  return {
    status,
    headers,
    body: "",
    host: "storage.example.com",
    bytes: 0,
    durationMs: 1,
  }
}

/** A stand-in for the storage API, as `OutboundHttp.request` reaches it. */
const outbound = vi.fn(
  async (
    url: string,
    init: OutboundRequest = {}
  ): Promise<OutboundResponse> => {
    const target = new URL(url)
    const call = `${init.method ?? "GET"} ${target.host}${target.pathname}`
    if (storage.down) {
      throw new OutboundHttpError(`${call} answered 503`, true, { status: 503 })
    }
    // Every call the API makes for itself is signed, like the links it hands out.
    expect(target.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/)
    if (init.method === "DELETE") {
      bucket.delete(target.pathname)
      return answer(204, {})
    }
    const size = bucket.get(target.pathname)
    if (size === undefined) {
      throw new OutboundHttpError(`${call} answered 404`, false, {
        status: 404,
      })
    }
    return answer(206, { "content-range": `bytes 0-0/${size}` })
  }
)

let app: INestApplication
let db: Database
let origin: string

beforeAll(async () => {
  const fixture = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(OutboundHttp)
    .useValue({ request: outbound })
    .overrideProvider(StorageClient)
    .useFactory({
      factory: (config: ConfigService<Env, true>, http: OutboundHttp) =>
        new StorageClient(withStorage(config), http),
      inject: [ConfigService, OutboundHttp],
    })
    .compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await listening(app)

  db = fixtureDatabase()
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  origin = config.get("CORS_ORIGIN", { infer: true }).split(",")[0]!.trim()
}, 60_000)

beforeEach(() => {
  storage.configured = true
  storage.down = false
  outbound.mockClear()
})

afterAll(async () => {
  await app?.close()
})

/** A write as `apps/web`'s `api()` sends it: an allowed `Origin` and the marker. */
function write(
  method: "post" | "delete",
  path: string,
  cookie: string
): request.Test {
  return request(app.getHttpServer())
    [method](`${API_BASE_PATH}${path}`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
    .set("Cookie", cookie)
}

function read(path: string, cookie: string): request.Test {
  return request(app.getHttpServer())
    .get(`${API_BASE_PATH}${path}`)
    .set("Cookie", cookie)
}

interface Account {
  cookie: string
  /** The User's UUID. */
  userId: string
  /** The Workspace this account acts in: its UUID. */
  workspaceId: string
  /** The same Workspace's `ws_` id, which paths carry. */
  ws: string
}

/** A signed-up account whose address is confirmed. */
async function signUp(name = "Ada Lovelace"): Promise<Account> {
  const response = await request(app.getHttpServer())
    .post(`${API_BASE_PATH}/auth/register`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
    .send({
      email: `e2e-${randomUUID()}@example.com`,
      password: PASSWORD,
      name,
    })
    .expect(201)
  await verifyEmail(db, uuidOf(response.body.data.user.id as string))
  const cookie = (response.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
  const envelope = sessionEnvelopeSchema.parse(
    (await read("/auth/me", cookie).expect(200)).body.data
  )
  const ws = envelope.workspaces[0]!.id
  return {
    cookie,
    userId: uuidOf(response.body.data.user.id as string),
    workspaceId: uuidOf(ws),
    ws,
  }
}

/** Another account, a Member of `owner`'s Workspace at `role`, acting in it. */
async function aMemberOf(owner: Account, role: MemberRole): Promise<Account> {
  const member = await signUp("Sam Okoro")
  await db
    .insert(members)
    .values({ workspaceId: owner.workspaceId, userId: member.userId, role })
  return { ...member, workspaceId: owner.workspaceId, ws: owner.ws }
}

const FILE = {
  name: "Q3 report.pdf",
  content_type: "application/pdf",
  size_bytes: 2048,
} as const

/** Starts one over HTTP; the response, so a test can expect a refusal. */
function start(account: Account, file: object = FILE): request.Test {
  return write(
    "post",
    `/workspaces/${account.ws}/uploads`,
    account.cookie
  ).send(file)
}

/** One started over HTTP: its record and its target. */
async function started(
  account: Account,
  file: object = FILE
): Promise<StartedUpload> {
  const response = await start(account, file).expect(201)
  return envelopeSchema(startedUploadSchema).parse(response.body).data
}

/** What the browser does next: sends `bytes` to the signed target. */
function send(target: StartedUpload["target"], bytes: number): void {
  expect(target.method).toBe("PUT")
  bucket.set(new URL(target.url).pathname, bytes)
}

function confirm(account: Account, id: string): request.Test {
  return write("post", `/uploads/${id}/confirm`, account.cookie)
}

/** One whose file is in storage and confirmed: its wire id. */
async function stored(account: Account, file: object = FILE): Promise<string> {
  const { upload, target } = await started(account, file)
  send(target, upload.size_bytes)
  await confirm(account, upload.id).expect(200)
  return upload.id
}

function entries(workspaceId: string, event: AuditEvent) {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.workspaceId, workspaceId),
        eq(auditEvents.event, event)
      )
    )
}

function rowsOf(workspaceId: string) {
  return db.select().from(uploads).where(eq(uploads.workspaceId, workspaceId))
}

/** The object's path in the bucket, as `core/object-key.ts` names it. */
function objectPath(account: Account, id: string): string {
  return `/files/workspaces/${account.workspaceId}/uploads/${uuidOf(id)}`
}

describe("starting an upload", () => {
  it("answers 201 with the upload, waiting, and one signed PUT for exactly that file", async () => {
    const owner = await signUp()

    const response = await start(owner).expect(201)

    expect(response.headers["cache-control"]).toBe("no-store")
    const { upload, target } = envelopeSchema(startedUploadSchema).parse(
      response.body
    ).data
    expect(upload).toMatchObject({
      workspace_id: owner.ws,
      ...FILE,
      confirmed_at: null,
      created_by: uuidToId(owner.userId, "usr"),
    })
    const url = new URL(target.url)
    // Named by the two ids alone: nothing the caller typed is in the path.
    expect(`${url.origin}${url.pathname}`).toBe(
      `https://storage.example.com${objectPath(owner, upload.id)}`
    )
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe(
      "content-length;content-type;host"
    )
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/)
    expect(target.headers).toEqual({ "Content-Type": "application/pdf" })
    expect(Date.parse(target.expires_at)).toBeGreaterThan(Date.now())
    // The secret signs the link and is not in it; signing called nothing.
    expect(JSON.stringify(response.body)).not.toContain(
      STORAGE.STORAGE_SECRET_ACCESS_KEY
    )
    expect(outbound).not.toHaveBeenCalled()

    const detail = await read(`/uploads/${upload.id}`, owner.cookie).expect(200)
    expect(detail.body.data).toEqual(upload)
    // Nothing is the Workspace's until the file has been seen.
    expect(await entries(owner.workspaceId, "upload.created")).toHaveLength(0)
  })

  it("refuses a type off the list, a size outside the limits, a path for a name and an unknown key as 422", async () => {
    const owner = await signUp()

    for (const file of [
      { ...FILE, content_type: "text/html" },
      { ...FILE, content_type: "image/svg+xml" },
      { ...FILE, size_bytes: 0 },
      { ...FILE, size_bytes: UPLOAD_MAX_BYTES + 1 },
      { ...FILE, name: "../../etc/passwd" },
      { ...FILE, name: "" },
      { ...FILE, workspace_id: owner.ws },
      { name: FILE.name },
    ]) {
      const refused = await start(owner, file).expect(422)
      expect(refused.body.code).toBe("validation_failed")
    }
    expect(await rowsOf(owner.workspaceId)).toHaveLength(0)
  })
})

describe("confirming an upload", () => {
  it("refuses until the file is in storage, then confirms it and records `upload.created` with its id and nothing else", async () => {
    const owner = await signUp()
    const { upload, target } = await started(owner)

    const early = await confirm(owner, upload.id).expect(409)
    expect(early.body.code).toBe("conflict")
    expect(await entries(owner.workspaceId, "upload.created")).toHaveLength(0)

    send(target, upload.size_bytes)
    const response = await confirm(owner, upload.id).expect(200)

    const confirmed = envelopeSchema(uploadSchema).parse(response.body).data
    expect(confirmed).toMatchObject({ id: upload.id, ...FILE })
    expect(confirmed.confirmed_at).not.toBeNull()
    const detail = await read(`/uploads/${upload.id}`, owner.cookie).expect(200)
    expect(detail.body.data).toEqual(confirmed)

    const events = await entries(owner.workspaceId, "upload.created")
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      actorType: "user",
      actorId: owner.userId,
    })
    // Ids only: not the file's name, not its type, not a link.
    expect(events[0]!.payload).toEqual({ upload_id: uuidOf(upload.id) })
  })

  it("answers a second confirm the same, and records nothing more", async () => {
    const owner = await signUp()
    const id = await stored(owner)
    const first = await read(`/uploads/${id}`, owner.cookie).expect(200)

    const again = await confirm(owner, id).expect(200)

    expect(again.body.data).toEqual(first.body.data)
    expect(await entries(owner.workspaceId, "upload.created")).toHaveLength(1)
  })

  it("refuses a file that is not the size the upload was started for", async () => {
    const owner = await signUp()
    const { upload, target } = await started(owner)
    send(target, upload.size_bytes + 1)

    const refused = await confirm(owner, upload.id).expect(409)

    expect(refused.body.code).toBe("conflict")
    const [row] = await rowsOf(owner.workspaceId)
    expect(row!.confirmedAt).toBeNull()
    expect(await entries(owner.workspaceId, "upload.created")).toHaveLength(0)
  })

  it("answers 503 when storage does not, and confirms on the next try", async () => {
    const owner = await signUp()
    const { upload, target } = await started(owner)
    send(target, upload.size_bytes)

    storage.down = true
    const failed = await confirm(owner, upload.id).expect(503)
    expect(failed.body.code).toBe("upstream_unavailable")
    expect((await rowsOf(owner.workspaceId))[0]!.confirmedAt).toBeNull()

    storage.down = false
    await confirm(owner, upload.id).expect(200)
  })

  it("refuses an upload that lapsed before it was confirmed", async () => {
    const owner = await signUp()
    const { upload, target } = await started(owner)
    send(target, upload.size_bytes)
    await db
      .update(uploads)
      .set({ createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) })
      .where(eq(uploads.id, uuidOf(upload.id)))

    const refused = await confirm(owner, upload.id).expect(409)

    expect(refused.body.code).toBe("conflict")
    expect(outbound).not.toHaveBeenCalled()
  })
})

describe("downloading", () => {
  it("answers a short-lived signed link that fetches the file as an attachment", async () => {
    const owner = await signUp()
    const id = await stored(owner)
    outbound.mockClear()

    const response = await read(`/uploads/${id}/download`, owner.cookie).expect(
      200
    )

    expect(response.headers["cache-control"]).toBe("no-store")
    const link = envelopeSchema(uploadDownloadSchema).parse(response.body).data
    const url = new URL(link.url)
    expect(`${url.origin}${url.pathname}`).toBe(
      `https://storage.example.com${objectPath(owner, id)}`
    )
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300")
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/)
    expect(url.searchParams.get("response-content-disposition")).toBe(
      "attachment; filename=\"Q3 report.pdf\"; filename*=UTF-8''Q3%20report.pdf"
    )
    expect(url.searchParams.get("response-content-type")).toBe(
      "application/pdf"
    )
    const lifetime = Date.parse(link.expires_at) - Date.now()
    expect(lifetime).toBeGreaterThan(0)
    expect(lifetime).toBeLessThanOrEqual(5 * 60 * 1000)
    expect(outbound).not.toHaveBeenCalled()
  })

  it("refuses an upload that was never confirmed", async () => {
    const owner = await signUp()
    const { upload } = await started(owner)

    const refused = await read(
      `/uploads/${upload.id}/download`,
      owner.cookie
    ).expect(409)

    expect(refused.body.code).toBe("conflict")
  })
})

describe("deleting an upload", () => {
  it("deletes the upload, keeps the audit event, and removes the file from storage", async () => {
    const owner = await signUp()
    const id = await stored(owner)
    expect(bucket.has(objectPath(owner, id))).toBe(true)

    await write("delete", `/uploads/${id}`, owner.cookie).expect(204)

    expect(bucket.has(objectPath(owner, id))).toBe(false)
    await read(`/uploads/${id}`, owner.cookie).expect(404)
    const events = await entries(owner.workspaceId, "upload.deleted")
    expect(events).toHaveLength(1)
    expect(events[0]!.payload).toEqual({ upload_id: uuidOf(id) })
  })

  it("deletes one that never arrived, and records nothing for it", async () => {
    const owner = await signUp()
    const { upload } = await started(owner)

    await write("delete", `/uploads/${upload.id}`, owner.cookie).expect(204)

    expect(await rowsOf(owner.workspaceId)).toHaveLength(0)
    expect(await entries(owner.workspaceId, "upload.deleted")).toHaveLength(0)
  })

  it("records the delete before it touches the file: storage failing leaves an object no row names, never a file gone with no event", async () => {
    const owner = await signUp()
    const id = await stored(owner)

    storage.down = true
    await write("delete", `/uploads/${id}`, owner.cookie).expect(204)

    expect(await rowsOf(owner.workspaceId)).toHaveLength(0)
    const events = await entries(owner.workspaceId, "upload.deleted")
    expect(events).toHaveLength(1)
    expect(events[0]!.payload).toEqual({ upload_id: uuidOf(id) })
    // The object is still in the bucket, and nothing signs a link to it.
    expect(bucket.has(objectPath(owner, id))).toBe(true)
    storage.down = false
    await read(`/uploads/${id}/download`, owner.cookie).expect(404)
  })
})

describe("listing uploads", () => {
  it("returns one keyset page, newest first, waiting ones included", async () => {
    const owner = await signUp()
    const older = await stored(owner)
    const newer = (await started(owner)).upload.id

    const response = await read(
      `/workspaces/${owner.ws}/uploads`,
      owner.cookie
    ).expect(200)

    const page = cursorPageSchema(uploadSchema).parse(response.body)
    expect(page.data.map((item) => item.id)).toEqual([newer, older])
    expect(page.data.map((item) => item.confirmed_at !== null)).toEqual([
      false,
      true,
    ])
    expect(page.has_more).toBe(false)
    expect(page.next_cursor).toBeNull()
  })

  it("walks two at a time with no row twice", async () => {
    const owner = await signUp()
    const ids = [
      (await started(owner)).upload.id,
      (await started(owner)).upload.id,
      (await started(owner)).upload.id,
    ]

    const first = cursorPageSchema(uploadSchema).parse(
      (
        await read(
          `/workspaces/${owner.ws}/uploads?limit=2`,
          owner.cookie
        ).expect(200)
      ).body
    )
    expect(first.has_more).toBe(true)
    const second = cursorPageSchema(uploadSchema).parse(
      (
        await read(
          `/workspaces/${owner.ws}/uploads?limit=2&cursor=${encodeURIComponent(first.next_cursor!)}`,
          owner.cookie
        ).expect(200)
      ).body
    )

    expect([...first.data, ...second.data].map((item) => item.id)).toEqual(
      [...ids].reverse()
    )
    expect(second.has_more).toBe(false)
  })
})

describe("the plan's storage (scope 06)", () => {
  const limit = PLAN_LIMITS.free.storageMb! * MB

  /** A row written directly: `bytes` the Workspace already holds. */
  async function holding(
    account: Account,
    bytes: number,
    row: { confirmedAt?: Date | null; createdAt?: Date } = {
      confirmedAt: new Date(),
    }
  ): Promise<void> {
    await db.insert(uploads).values({
      workspaceId: account.workspaceId,
      name: "held.zip",
      contentType: "application/zip",
      sizeBytes: bytes,
      ...row,
    })
  }

  it("lets a file in up to the last byte, and refuses the next as 403 plan_limit_reached naming the limit", async () => {
    const owner = await signUp()
    await holding(owner, limit - 10)

    await start(owner, { ...FILE, size_bytes: 10 }).expect(201)
    const refused = await start(owner, { ...FILE, size_bytes: 1 }).expect(403)

    expect(refused.body).toMatchObject({
      code: "plan_limit_reached",
      limit: { key: "storageMb", value: PLAN_LIMITS.free.storageMb },
      current: PLAN_LIMITS.free.storageMb,
      upgrade_path: "pro",
    })
    // The refused upload left no row behind.
    expect(await rowsOf(owner.workspaceId)).toHaveLength(2)
  })

  it("holds a place for an upload still on its way, and gives it back once it lapses", async () => {
    const owner = await signUp()
    await holding(owner, limit, { confirmedAt: null })
    await start(owner).expect(403)

    await db
      .update(uploads)
      .set({ createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) })
      .where(eq(uploads.workspaceId, owner.workspaceId))
    await start(owner).expect(201)
  })

  it("is lifted by the plan above", async () => {
    const owner = await signUp()
    await holding(owner, limit)
    await start(owner).expect(403)

    await onPlan(db, owner.workspaceId, "pro")

    await start(owner).expect(201)
  })

  it("is in the session envelope, as the plan table has it", async () => {
    const owner = await signUp()

    const session = sessionEnvelopeSchema.parse(
      (await read("/auth/me", owner.cookie).expect(200)).body.data
    )

    expect(session.workspaces[0]!.limits.storageMb).toBe(
      PLAN_LIMITS.free.storageMb
    )
  })
})

describe("a deployment with no bucket", () => {
  it("answers 409 provider_unavailable wherever storage is needed, and still lists, reads and deletes", async () => {
    const owner = await signUp()
    const id = await stored(owner)
    const waiting = (await started(owner)).upload.id
    outbound.mockClear()

    storage.configured = false

    for (const refused of [
      await start(owner).expect(409),
      await confirm(owner, waiting).expect(409),
      await read(`/uploads/${id}/download`, owner.cookie).expect(409),
    ]) {
      expect(refused.body.code).toBe("provider_unavailable")
    }
    const page = await read(
      `/workspaces/${owner.ws}/uploads`,
      owner.cookie
    ).expect(200)
    expect(page.body.data).toHaveLength(2)
    await read(`/uploads/${id}`, owner.cookie).expect(200)

    // Only the row goes: there is no bucket to ask.
    await write("delete", `/uploads/${id}`, owner.cookie).expect(204)
    await read(`/uploads/${id}`, owner.cookie).expect(404)
    expect(await entries(owner.workspaceId, "upload.deleted")).toHaveLength(1)
    expect(outbound).not.toHaveBeenCalled()
  })
})

describe("the role floors", () => {
  it("lets a viewer list, read and download, and refuses every write with 403", async () => {
    const owner = await signUp()
    const viewer = await aMemberOf(owner, "viewer")
    const id = await stored(owner)
    const waiting = (await started(owner)).upload.id

    await read(`/workspaces/${owner.ws}/uploads`, viewer.cookie).expect(200)
    await read(`/uploads/${id}`, viewer.cookie).expect(200)
    await read(`/uploads/${id}/download`, viewer.cookie).expect(200)

    await start(viewer).expect(403)
    await confirm(viewer, waiting).expect(403)
    await write("delete", `/uploads/${id}`, viewer.cookie).expect(403)
    expect(await rowsOf(owner.workspaceId)).toHaveLength(2)
  })

  it("lets a member upload, confirm and delete", async () => {
    const owner = await signUp()
    const member = await aMemberOf(owner, "member")

    const id = await stored(member)
    await write("delete", `/uploads/${id}`, member.cookie).expect(204)
  })
})

describe("tenant isolation", () => {
  it("answers another Workspace's upload 404 on every route, keeps it out of the list, and never asks storage about it", async () => {
    const ada = await signUp("Ada Lovelace")
    const grace = await signUp("Grace Hopper")
    const id = await stored(ada)
    const waiting = await started(ada)
    send(waiting.target, waiting.upload.size_bytes)
    outbound.mockClear()

    // Not found, and nothing of it: the problem document carries no upload.
    for (const refused of [
      await read(`/uploads/${id}`, grace.cookie).expect(404),
      await read(`/uploads/${id}/download`, grace.cookie).expect(404),
      await confirm(grace, id).expect(404),
      await confirm(grace, waiting.upload.id).expect(404),
      await write("delete", `/uploads/${id}`, grace.cookie).expect(404),
    ]) {
      expect(refused.body.code).toBe("not_found")
      expect(refused.body.data).toBeUndefined()
      expect(JSON.stringify(refused.body)).not.toContain(FILE.name)
    }

    const hers = await read(
      `/workspaces/${grace.ws}/uploads`,
      grace.cookie
    ).expect(200)
    expect(hers.body.data).toEqual([])
    await read(`/workspaces/${ada.ws}/uploads`, grace.cookie).expect(404)
    await write("post", `/workspaces/${ada.ws}/uploads`, grace.cookie)
      .send(FILE)
      .expect(404)

    // Ada's Workspace holds what she made, unchanged: her file is still in
    // the bucket, her waiting upload is still waiting, and storage was
    // never asked on Grace's word.
    expect(outbound).not.toHaveBeenCalled()
    expect(bucket.has(objectPath(ada, id))).toBe(true)
    const rows = await rowsOf(ada.workspaceId)
    expect(rows).toHaveLength(2)
    expect(
      rows.find((row) => row.id === uuidOf(waiting.upload.id))!.confirmedAt
    ).toBeNull()
    expect(await entries(ada.workspaceId, "upload.created")).toHaveLength(1)
    expect(await entries(ada.workspaceId, "upload.deleted")).toHaveLength(0)
  })

  it("finds nothing of another Workspace below the guard: the service, in its caller's scope, reads and writes only there", async () => {
    const ada = await signUp("Ada Lovelace")
    const grace = await signUp("Grace Hopper")
    const hers = uuidOf(await stored(ada))
    outbound.mockClear()

    // Grace's own scope, as the guard would build it for her Workspace,
    // holding an id the guard would never have let through.
    const scope: WorkspaceContext = {
      requestId: randomUUID(),
      actor: { kind: "user", userId: grace.userId, sessionId: randomUUID() },
      workspaceId: grace.workspaceId,
      role: "owner",
    }
    const service = app.get(UploadsService)
    const asGrace = <T>(work: () => Promise<T>): Promise<T> =>
      app.get(TenantScopes).run(
        {
          workspaceId: grace.workspaceId,
          statementTimeoutMs: apiConfig.statementTimeouts.mutation,
          context: scope,
          throwOnAfterCommitError: true,
        },
        work
      )

    await expect(asGrace(() => service.get(scope, hers))).rejects.toThrow(
      NotFoundException
    )
    await expect(asGrace(() => service.confirm(scope, hers))).rejects.toThrow(
      NotFoundException
    )
    await expect(asGrace(() => service.download(scope, hers))).rejects.toThrow(
      NotFoundException
    )
    // A delete of what is not there is no delete at all.
    await asGrace(() => service.remove(scope, hers))

    expect(outbound).not.toHaveBeenCalled()
    expect(bucket.has(objectPath(ada, uuidToId(hers, "upl")))).toBe(true)
    expect(await rowsOf(ada.workspaceId)).toHaveLength(1)
    expect(await rowsOf(grace.workspaceId)).toHaveLength(0)
    expect(await entries(ada.workspaceId, "upload.deleted")).toHaveLength(0)
    expect(await entries(grace.workspaceId, "upload.deleted")).toHaveLength(0)

    // And a service token is refused by the service itself, not only by the
    // guard's mode check, whichever scopes it holds.
    const token: WorkspaceContext = {
      ...scope,
      actor: {
        kind: "service_token",
        tokenId: randomUUID(),
        workspaceId: grace.workspaceId,
        scopes: ["projects:read", "projects:write"],
      },
    }
    await expect(
      asGrace(() => service.get(token, hers))
    ).rejects.toSatisfy(
      (error) => error instanceof HttpException && error.getStatus() === 403
    )
  })

  it("refuses a service token on every route: each takes a browser session only", async () => {
    const owner = await signUp()
    const id = await stored(owner)
    const { token } = await aServiceTokenIn(db, {
      workspaceId: owner.workspaceId,
      createdBy: owner.userId,
      scopes: ["projects:read"],
    })
    const bearer = (
      method: "get" | "post" | "delete",
      path: string
    ): request.Test =>
      request(app.getHttpServer())
        [method](`${API_BASE_PATH}${path}`)
        .set("Authorization", `Bearer ${token}`)

    await bearer("get", `/workspaces/${owner.ws}/uploads`).expect(403)
    await bearer("post", `/workspaces/${owner.ws}/uploads`)
      .send(FILE)
      .expect(403)
    await bearer("get", `/uploads/${id}`).expect(403)
    await bearer("post", `/uploads/${id}/confirm`).expect(403)
    await bearer("get", `/uploads/${id}/download`).expect(403)
    await bearer("delete", `/uploads/${id}`).expect(403)

    const rows = await rowsOf(owner.workspaceId)
    expect(rows).toHaveLength(1)
    expect(bucket.has(objectPath(owner, id))).toBe(true)
  })

  it("answers an unknown id 404 and a malformed or mis-prefixed one 422", async () => {
    const owner = await signUp()

    await read(
      `/uploads/${uuidToId(randomUUID(), "upl")}`,
      owner.cookie
    ).expect(404)
    await read("/uploads/not-an-id", owner.cookie).expect(422)
    await read(`/uploads/${owner.ws}`, owner.cookie).expect(422)
  })
})
