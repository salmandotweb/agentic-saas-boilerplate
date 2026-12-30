import { randomUUID } from "node:crypto"
import type { Server } from "node:http"

import { type INestApplication, Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import { sessionEnvelopeSchema } from "@acme/shared/schemas"
import type { Job } from "bullmq"
import { sql } from "drizzle-orm"
import express from "express"
import { PARAMS_PROVIDER_TOKEN, Logger as PinoLoggerService } from "nestjs-pino"
import request from "supertest"
import type { MockInstance } from "vitest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { OutboundHttp } from "../src/common/http/outbound-http.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import { AuditService } from "../src/modules/audit/audit.service.js"
import { mailTransportFor } from "../src/modules/mail/mail-worker.module.js"
import { mailConfig } from "../src/modules/mail/mail.config.js"
import { MailProcessor } from "../src/modules/mail/mail.processor.js"
import type { MailQueue } from "../src/modules/mail/mail.service.js"
import {
  type MailTransport,
  ResendTransport,
} from "../src/modules/mail/mail.transport.js"
import type { SendMailJobData } from "../src/modules/mail/send-mail.job.js"
import { loggerConfig } from "../src/telemetry/logger.config.js"
import { requestLogOptions } from "../src/telemetry/request-log.js"

import { spyOnMailQueue } from "./builders.js"

/**
 * What the logs hold, read from the stream itself (scope 10, "Logging,
 * request correlation, health endpoints"; architecture 07 § Logging and
 * redaction, § Invariants): the booted app writes through production's
 * logger options, at the most verbose level so a debug line cannot hide a
 * leak, into a captured stream, while it is driven through sign-up,
 * verification, an invitation and its acceptance, a Project, a reset, a
 * server fault and paths that carry credentials — with a planted cookie,
 * bearer token, API key, query tokens, a nested invitation path, password,
 * prompt and payload on the way — and the jobs those requests queued are run
 * through their processors.
 *
 * Then: every line a request wrote carries its `request_id`; every line a
 * job wrote carries its name, its id and the `request_id` of the request
 * that queued it; every credential path is scrubbed; a server fault is
 * logged with its query and not the values bound to it; and no line holds
 * any of the planted or issued secrets. It runs with `NODE_ENV` `test`, whose
 * log transport writes no link, and then delivers the mails through the
 * transport production picks, `ResendTransport` with a planted
 * `RESEND_API_KEY`, over a real `OutboundHttp` (its loopback test seam) to a
 * stub of Resend this spec starts — three sent, one Resend refuses and one it
 * fails, each answer echoing the mail and its bearer back.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`.
 */

interface Line {
  level: string
  msg: string
  request_id?: string
  [field: string]: unknown
}

const written: string[] = []
const lines = (): Line[] => written.map((line) => JSON.parse(line) as Line)

/** Distinct per run, so a match can only be this spec's own. */
const tag = randomUUID().replaceAll("-", "")
const PLANTED = {
  cookie: `planted-cookie-${tag}`,
  bearer: `planted-bearer-${tag}`,
  apiKey: `planted-api-key-${tag}`,
  queryToken: `planted-query-token-${tag}`,
  accessToken: `planted-access-token-${tag}`,
  pathToken: `planted-path-token-${tag}`,
  nextToken: `planted-next-token-${tag}`,
  resendKey: `re_planted_${tag}`,
  password: `planted password ${tag}`,
  newPassword: `planted new password ${tag}`,
  prompt: `Planted prompt: draft our launch plan ${tag}`,
  payload: `planted-payload-${tag}`,
}

/** Secrets the app issued along the way: session secrets and link tokens. */
const issued: string[] = []

/** The link tokens among them, which each mail carries. */
const linkTokens: string[] = []

/** The lines each request wrote between its call and its access line. */
const windows: Array<{ id: string; lines: Line[] }> = []

/** The lines each job wrote while its processor ran it, and how it ended. */
const jobRuns: Array<{
  enqueuedBy: string
  job: Job
  lines: Line[]
  ok: boolean
}> = []

/** What the Resend stub received, and what it answers the next call with. */
interface ResendStub {
  url: string
  /**
   * Each request as it arrived: its bearer, its raw body, and the mail's
   * two parts read from that body.
   */
  received: Array<{
    authorization: string | undefined
    body: string
    html: string
    text: string
  }>
  answer: {
    status: number
    body: (received: ResendStub["received"][number]) => unknown
  }
  close: () => Promise<void>
}

let app: INestApplication
let origin: string
let mail: MockInstance<MailQueue["add"]>
let config: ConfigService<Env, true>
let resend: ResendStub
let productionTransport: MailTransport

function secretOf(response: request.Response): string {
  const cookie = (response.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
  issued.push(cookie.slice("acme_session=".length))
  return cookie
}

/**
 * Sends one request under the request id `id` and keeps the lines written
 * from the call to the request's own access line, which `pino-http` writes
 * when the response finishes.
 */
async function exchange(
  id: string,
  call: (http: ReturnType<typeof request>) => request.Test,
  status: number
): Promise<request.Response> {
  const from = written.length
  const response = await call(request(app.getHttpServer()))
    .set("X-Request-Id", id)
    .expect(status)
  await vi.waitFor(() =>
    expect(
      lines()
        .slice(from)
        .some((line) => line.msg === "request" && line.request_id === id)
    ).toBe(true)
  )
  windows.push({ id, lines: lines().slice(from) })
  return response
}

function write(
  http: ReturnType<typeof request>,
  method: "post" | "patch",
  path: string,
  cookie?: string
): request.Test {
  const call = http[method](`${API_BASE_PATH}${path}`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
  return cookie ? call.set("Cookie", cookie) : call
}

/** The job `add` returned for the last mail of `template` queued to `email`. */
async function mailJob(email: string, template: string): Promise<Job> {
  const index = mail.mock.calls.findLastIndex(
    ([, data]) => data.template === template && data.to.includes(email)
  )
  if (index === -1) throw new Error(`No ${template} was queued to ${email}`)
  return (await mail.mock.results[index]!.value) as Job
}

/**
 * Runs `job` through `process` and keeps the lines it wrote. A job that
 * fails is kept too: its failure is a line to read, and the processor
 * rethrows for BullMQ, which is not here.
 */
async function runThrough(
  enqueuedBy: string,
  job: Job,
  process: (job: Job) => Promise<void>
): Promise<void> {
  const from = written.length
  const ok = await process(job).then(
    () => true,
    () => false
  )
  jobRuns.push({ enqueuedBy, job, lines: lines().slice(from), ok })
}

/** Resend's answers: a mail taken, a mail refused, and an outage. */
const SENT: ResendStub["answer"] = {
  status: 200,
  body: () => ({ id: randomUUID() }),
}
const REFUSED: ResendStub["answer"] = {
  status: 422,
  body: (received) => ({
    name: "validation_error",
    message: `Refused ${received.authorization}: ${received.body}`,
  }),
}
const UNAVAILABLE: ResendStub["answer"] = {
  status: 503,
  body: (received) => ({
    name: "internal_server_error",
    message: `Could not send for ${received.authorization}: ${received.body}`,
  }),
}

/**
 * A stand-in for Resend's `POST /emails` on loopback. By default it takes
 * the mail; a case sets `answer` to refuse or fail one, and every answer
 * can quote what it received, as an upstream error sometimes does.
 */
async function aResendStub(): Promise<ResendStub> {
  const stub: ResendStub = {
    url: "",
    received: [],
    answer: SENT,
    close: async () => undefined,
  }
  const server = express()
  server.post("/emails", express.text({ type: "*/*" }), (req, res) => {
    const body = String(req.body)
    const { html = "", text = "" } = JSON.parse(body) as {
      html?: string
      text?: string
    }
    const received = {
      authorization: req.headers.authorization,
      body,
      html,
      text,
    }
    stub.received.push(received)
    res.status(stub.answer.status).json(stub.answer.body(received))
  })
  const listening = await new Promise<Server>((resolve) => {
    const started = server.listen(0, "127.0.0.1", () => resolve(started))
  })
  const address = listening.address()
  const port = typeof address === "object" && address ? address.port : 0
  stub.url = `http://127.0.0.1:${port}`
  stub.close = () =>
    new Promise((resolve) => {
      listening.close(() => resolve())
    })
  return stub
}

/**
 * The `ConfigService` a production worker reads, as far as mail goes:
 * production refuses to boot without `RESEND_API_KEY`, so with it.
 */
function productionConfig(): ConfigService<Env, true> {
  const values: Partial<Env> = {
    NODE_ENV: "production",
    APP_URL: config.get("APP_URL", { infer: true }),
    RESEND_API_KEY: PLANTED.resendKey,
  }
  return {
    get: (key: keyof Env) => values[key],
  } as unknown as ConfigService<Env, true>
}

/**
 * A real `OutboundHttp`, on the test seam that admits loopback and plain
 * `http:`, whose calls to Resend's address go to the stub instead: the
 * transport production builds is otherwise untouched.
 */
function outboundToStub(): OutboundHttp {
  const outbound = OutboundHttp.forTests({ loopback: true, http: true })
  const send = outbound.request.bind(outbound)
  vi.spyOn(outbound, "request").mockImplementation((url, init) =>
    send(
      url === mailConfig.resendEmailsUrl ? `${resend.url}/emails` : url,
      init
    )
  )
  return outbound
}

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  })
    .overrideProvider(PARAMS_PROVIDER_TOKEN)
    .useValue({
      pinoHttp: [
        { ...requestLogOptions("api", "production", false), level: "trace" },
        { write: (line: string) => void written.push(line) },
      ],
    })
    .compile()

  app = configureApp(fixture.createNestApplication({ bufferLogs: true }))
  app.useLogger(app.get(PinoLoggerService))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await app.init()

  config = app.get<ConfigService<Env, true>>(ConfigService)
  origin = config.get("CORS_ORIGIN", { infer: true }).split(",")[0]!.trim()
  mail = spyOnMailQueue(app)
  resend = await aResendStub()

  await drive()
}, 60_000)

afterAll(async () => {
  vi.restoreAllMocks()
  await resend?.close()
  await app?.close()
})

/** Everything whose lines the cases below read, in one pass. */
async function drive(): Promise<void> {
  const owner = `e2e-${randomUUID()}@example.com`
  const invitee = `e2e-${randomUUID()}@example.com`

  // Sign-up: a password in the body, and `verify-email` queued from a scope
  // that has no request context of its own.
  const registered = await exchange(
    "req_redaction_register",
    (http) =>
      write(http, "post", "/auth/register").send({
        email: owner,
        password: PLANTED.password,
        name: "Ada Lovelace",
      }),
    201
  )
  let cookie = secretOf(registered)

  // A planted cookie, bearer token and API key beside the real session.
  await exchange(
    "req_redaction_me",
    (http) =>
      http
        .get(`${API_BASE_PATH}/auth/me`)
        .set("Cookie", `${cookie}; other=${PLANTED.cookie}`)
        .set("Authorization", `Bearer ${PLANTED.bearer}`)
        .set("X-Api-Key", PLANTED.apiKey),
    403
  )
  // Mixed credentials fail closed. Read the session separately while preserving
  // the refused request above as evidence that every planted secret was scrubbed.
  const me = await exchange(
    "req_redaction_session",
    (http) => http.get(`${API_BASE_PATH}/auth/me`).set("Cookie", cookie),
    200
  )
  const session = sessionEnvelopeSchema.parse(me.body.data)
  const ws = session.workspaces[0]!.id

  const verify = await mailJob(owner, "verify-email")
  const verifyToken = (verify.data as SendMailJobData).props["token"] as string
  issued.push(verifyToken)
  linkTokens.push(verifyToken)
  await exchange(
    "req_redaction_verify",
    (http) => write(http, "post", "/auth/verify").send({ token: verifyToken }),
    204
  )

  // An invitation, its link read without a session and accepted with one.
  await exchange(
    "req_redaction_invite",
    (http) =>
      write(http, "post", `/workspaces/${ws}/members`, cookie).send({
        email: invitee,
        role: "viewer",
      }),
    201
  )
  const invitation = await mailJob(invitee, "workspace-invitation")
  const acceptUrl = (invitation.data as SendMailJobData).props[
    "acceptUrl"
  ] as string
  const invitationToken = acceptUrl.slice(acceptUrl.lastIndexOf("/") + 1)
  issued.push(invitationToken)
  linkTokens.push(invitationToken)
  await exchange(
    "req_redaction_preview",
    (http) => http.get(`${API_BASE_PATH}/invitations/${invitationToken}`),
    200
  )
  const inviteeCookie = secretOf(
    await exchange(
      "req_redaction_register_invitee",
      (http) =>
        write(http, "post", "/auth/register").send({
          email: invitee,
          password: PLANTED.password,
          name: "Grace Hopper",
        }),
      201
    )
  )
  await exchange(
    "req_redaction_accept",
    (http) =>
      write(
        http,
        "post",
        `/invitations/${invitationToken}/accept`,
        inviteeCookie
      ),
    200
  )

  // Credentials in paths and queries the API does not serve.
  await exchange(
    "req_redaction_unknown_invitation",
    (http) => http.get(`${API_BASE_PATH}/invitations/${PLANTED.pathToken}`),
    404
  )
  await exchange(
    "req_redaction_query_token",
    (http) =>
      http.get(`${API_BASE_PATH}/auth/reset?token=${PLANTED.queryToken}`),
    404
  )
  // A query the API does serve: a bearer token by another name, and an
  // invitation link nested in `next`, as the web's sign-in carries one.
  await exchange(
    "req_redaction_query_nested",
    (http) =>
      http.get(
        `${API_BASE_PATH}/auth/me?access_token=${PLANTED.accessToken}&next=%2Finvite%2F${PLANTED.nextToken}`
      ),
    401
  )
  await request(app.getHttpServer())
    .get(`/invite/${PLANTED.pathToken}`)
    .expect(404)

  // A Project whose description is a prompt: a body, which no line holds.
  await exchange(
    "req_redaction_project",
    (http) =>
      write(http, "post", `/workspaces/${ws}/projects`, cookie).send({
        name: "Launch plan",
        description: PLANTED.prompt,
      }),
    201
  )

  // A server fault: the audit insert fails, carrying a planted prompt and
  // payload as the values bound to its query.
  const audit = app.get(AuditService)
  const record = audit.record.bind(audit)
  const failing = vi
    .spyOn(audit, "record")
    .mockImplementation(async (tx, entry) => {
      if (entry.event !== "project.created") return record(tx, entry)
      await tx.execute(
        sql`insert into audit_events (event, payload) values (${entry.event}, ${JSON.stringify({ prompt: PLANTED.prompt, payload: PLANTED.payload })}::jsonb)`
      )
    })
  await exchange(
    "req_redaction_fault",
    (http) =>
      write(http, "post", `/workspaces/${ws}/projects`, cookie).send({
        name: "Leaky",
      }),
    500
  )
  failing.mockRestore()

  // A reset: its mail is queued off the request path, and the new password
  // goes in the confirmation's body.
  await exchange(
    "req_redaction_reset",
    (http) => write(http, "post", "/auth/reset").send({ email: owner }),
    202
  )
  await vi.waitFor(() => mailJob(owner, "password-reset"))
  const reset = await mailJob(owner, "password-reset")
  const resetToken = (reset.data as SendMailJobData).props["token"] as string
  issued.push(resetToken)
  linkTokens.push(resetToken)
  cookie = secretOf(
    await exchange(
      "req_redaction_reset_confirm",
      (http) =>
        write(http, "post", "/auth/reset/confirm").send({
          token: resetToken,
          password: PLANTED.newPassword,
        }),
      200
    )
  )

  // A line someone wrote in a hurry, with every name that must not appear.
  new Logger("RedactionProbe").log(
    {
      token: PLANTED.queryToken,
      cookie: PLANTED.cookie,
      prompt: PLANTED.prompt,
      payload: PLANTED.payload,
      password: PLANTED.password,
      details: { authorization: PLANTED.bearer, payload: PLANTED.payload },
    },
    "probe"
  )

  // The jobs those requests queued, through their processors: the mails
  // through the transport this environment picks, then production's, which
  // sends all three, and has one refused and one fail.
  const mails = [
    ["req_redaction_register", verify],
    ["req_redaction_invite", invitation],
    ["req_redaction_reset", reset],
  ] as const
  productionTransport = mailTransportFor(productionConfig(), outboundToStub())
  for (const transport of [
    mailTransportFor(config, new OutboundHttp()),
    productionTransport,
  ]) {
    const mailer = new MailProcessor(transport)
    for (const [enqueuedBy, job] of mails) {
      await runThrough(enqueuedBy, job, (job) =>
        mailer.process(job as Job<SendMailJobData, void, string>)
      )
    }
  }
  const mailer = new MailProcessor(productionTransport)
  for (const [answer, [enqueuedBy, job]] of [
    [REFUSED, mails[0]],
    [UNAVAILABLE, mails[2]],
  ] as const) {
    resend.answer = answer
    await runThrough(enqueuedBy, job, (job) =>
      mailer.process(job as Job<SendMailJobData, void, string>)
    )
  }
  resend.answer = SENT
}

describe("the captured log stream", () => {
  it("runs under NODE_ENV test, where the mail log carries no link", () => {
    expect(config.get("NODE_ENV", { infer: true })).toBe("test")
    const mailLines = lines().filter(
      (line) => line.msg === "mail logged, not sent"
    )
    expect(mailLines).toHaveLength(3)
    for (const line of mailLines) expect(line).not.toHaveProperty("link")
  })

  it("delivers through Resend under production's configuration, bearer and links and all", () => {
    expect(productionTransport).toBeInstanceOf(ResendTransport)
    // What makes the absence below mean something: the key went out as the
    // bearer, and each mail carried its link, token and all, in both the
    // HTML and the text part @acme/email renders.
    expect(resend.received).toHaveLength(5)
    for (const { authorization, html, text } of resend.received) {
      expect(authorization).toBe(`Bearer ${PLANTED.resendKey}`)
      expect(html).toMatch(/^<!DOCTYPE html/)
      expect(text).not.toBe("")
    }
    expect(linkTokens).toHaveLength(3)
    for (const token of linkTokens) {
      expect(
        resend.received.some(
          ({ html, text }) => html.includes(token) && text.includes(token)
        )
      ).toBe(true)
    }

    const sent = lines().filter((line) => line.msg === "mail sent")
    expect(sent).toHaveLength(3)
    for (const line of sent) {
      expect(line).toMatchObject({ queue: "mail", job: "send-mail" })
      expect(line.resend_id).toEqual(expect.any(String))
    }
    const outbound = lines().filter((line) => line.msg === "outbound request")
    expect(outbound).toHaveLength(3)
    for (const line of outbound) {
      expect(line).toMatchObject({ method: "POST", status: 200 })
    }

    const failed = jobRuns
      .filter(({ ok }) => !ok)
      .map(({ lines }) => lines.find((line) => line.msg === "job failed"))
    expect(failed).toEqual([
      expect.objectContaining({
        status: "discarded",
        err: expect.objectContaining({ type: "UnrecoverableError" }),
      }),
      expect.objectContaining({
        status: "failed",
        err: expect.objectContaining({
          type: "MailDeliveryError",
          retryable: true,
        }),
      }),
    ])
  })

  it("writes every line of a request with that request's id", () => {
    expect(windows.length).toBeGreaterThanOrEqual(12)
    for (const { id, lines } of windows) {
      expect(lines.length).toBeGreaterThan(0)
      for (const line of lines) {
        expect({ msg: line.msg, request_id: line.request_id }).toEqual({
          msg: line.msg,
          request_id: id,
        })
      }
    }
  })

  it("writes every line of a job with its name, its id and the id of the request that queued it", () => {
    expect(jobRuns).toHaveLength(8)
    for (const { enqueuedBy, job, lines, ok } of jobRuns) {
      expect(lines.map((line) => line.msg)).toEqual(
        expect.arrayContaining(["job started", ok ? "job ok" : "job failed"])
      )
      for (const line of lines) {
        expect(line).toMatchObject({
          queue: job.queueName,
          job: job.name,
          job_id: job.id,
          request_id: enqueuedBy,
        })
      }
    }
  })

  it("scrubs every credential a logged path carries", () => {
    const paths = lines()
      .filter((line) => line.msg === "request")
      .map((line) => line.path as string)

    expect(paths).toContain("/api/v1/invitations/[redacted]")
    expect(
      paths.filter((path) => path.startsWith("/api/v1/invitations/"))
    ).toEqual([
      "/api/v1/invitations/[redacted]",
      "/api/v1/invitations/[redacted]",
      "/api/v1/invitations/[redacted]",
    ])
    expect(paths).toContain("/api/v1/auth/reset?token=[redacted]")
    expect(paths).toContain(
      "/api/v1/auth/me?access_token=[redacted]&next=%2Finvite%2F[redacted]"
    )
  })

  it("logs a server fault with its query and without the values bound to it", () => {
    const fault = windows.find(({ id }) => id === "req_redaction_fault")!
    const failed = fault.lines.find((line) => line.msg === "request failed")

    expect(failed).toMatchObject({
      level: "error",
      status: 500,
      code: "internal",
      err: {
        type: "DrizzleQueryError",
        params: loggerConfig.redactCensor,
      },
    })
    const err = failed!.err as { query: string; message: string }
    expect(err.query).toContain("insert into audit_events")
    expect(err.message).toContain(`params: ${loggerConfig.redactCensor}`)
  })

  it("censors every sensitive name on a hand-written line", () => {
    const probe = lines().find((line) => line.msg === "probe")

    expect(probe).toMatchObject({
      token: loggerConfig.redactCensor,
      cookie: loggerConfig.redactCensor,
      prompt: loggerConfig.redactCensor,
      payload: loggerConfig.redactCensor,
      password: loggerConfig.redactCensor,
      details: {
        authorization: loggerConfig.redactCensor,
        payload: loggerConfig.redactCensor,
      },
    })
  })

  it("holds no cookie, token, password, prompt or payload value on any line", () => {
    const secrets = [...Object.values(PLANTED), ...issued]
    expect(issued).toHaveLength(6)
    expect(written.length).toBeGreaterThan(50)
    for (const line of written) {
      for (const secret of secrets) expect(line).not.toContain(secret)
    }
  })
})
