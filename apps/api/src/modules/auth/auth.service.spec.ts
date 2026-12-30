import { Logger } from "@nestjs/common"
import type { ConfigService } from "@nestjs/config"

import type { CursorCodec } from "../../common/http/cursor.js"
import { ProblemException } from "../../common/problems/problem.exception.js"
import type { Env } from "../../config/env.js"
import type { UserRow } from "../../database/schema/index.js"
import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { type MailQueue, MailService } from "../mail/mail.service.js"
import { SEND_MAIL_JOB } from "../mail/send-mail.job.js"
import type { WorkspacesService } from "../workspaces/workspaces.service.js"
import type { AuthRepository, EmailVerification } from "./auth.repository.js"
import { AuthService } from "./auth.service.js"
import { hashSecret } from "./core/session-token.js"

/**
 * The `welcome` a verification queues (scope 01): one, from the link that
 * verifies the address first, and none from a link spent after it. The
 * repository answers which link that was — its guarded write decides it, and
 * `test/auth.e2e-spec.ts` proves it against PostgreSQL — and the `mail`
 * queue is mocked at its boundary behind the real `MailService`.
 */

const ADA: UserRow = {
  id: "01990000-0000-7000-8000-000000000001",
  email: "ada@example.com",
  emailVerifiedAt: new Date("2026-09-28T09:00:00Z"),
  name: "Ada Lovelace",
  avatarUrl: null,
  passwordHash: null,
  deletedAt: null,
  createdAt: new Date("2026-09-27T09:00:00Z"),
  updatedAt: new Date("2026-09-28T09:00:00Z"),
}

const FIRST: EmailVerification = { userId: ADA.id, firstVerified: ADA }
const REPEAT: EmailVerification = { userId: ADA.id, firstVerified: null }

function service() {
  const add = vi.fn(async () => ({ id: "job" }))
  const verifyEmailWithToken =
    vi.fn<(tokenHash: string) => Promise<EmailVerification | null>>()
  const config = {
    get: (name: keyof Env) =>
      name === "API_URL" ? "https://api.acme.test" : undefined,
  } as unknown as ConfigService<Env, true>
  const auth = new AuthService(
    { verifyEmailWithToken } as unknown as AuthRepository,
    new MailService({ add } as unknown as MailQueue),
    {} as WorkspacesService,
    {} as CursorCodec,
    config
  )
  return { auth, add, verifyEmailWithToken }
}

describe("AuthService.verifyEmail", () => {
  beforeEach(() => {
    vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined)
    vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("queues one welcome, keyed by the account, from the link that verifies the address first", async () => {
    const { auth, add, verifyEmailWithToken } = service()
    verifyEmailWithToken.mockResolvedValueOnce(FIRST)

    await auth.verifyEmail("the-link-token")

    expect(verifyEmailWithToken).toHaveBeenCalledWith(
      hashSecret("the-link-token")
    )
    expect(add).toHaveBeenCalledTimes(1)
    expect(add).toHaveBeenCalledWith(
      SEND_MAIL_JOB,
      expect.objectContaining({
        to: [ADA.email],
        template: "welcome",
        props: { name: ADA.name },
      }),
      { ...queueConfig.jobOptions[QUEUES.MAIL], jobId: `welcome/${ADA.id}` }
    )
  })

  it("queues none for a link spent once the address is verified", async () => {
    const { auth, add, verifyEmailWithToken } = service()
    verifyEmailWithToken
      .mockResolvedValueOnce(FIRST)
      .mockResolvedValueOnce(REPEAT)

    await auth.verifyEmail("the-sign-up-link")
    await auth.verifyEmail("the-resent-link")

    expect(add).toHaveBeenCalledTimes(1)
  })

  it("answers a dead link 404 and queues nothing", async () => {
    const { auth, add, verifyEmailWithToken } = service()
    verifyEmailWithToken.mockResolvedValueOnce(null)

    const refused = await auth
      .verifyEmail("a-dead-link")
      .catch((error: unknown) => error)

    expect(refused).toBeInstanceOf(ProblemException)
    expect(refused).toMatchObject({ code: "not_found" })
    expect(add).not.toHaveBeenCalled()
  })

  it("still verifies when the welcome cannot be queued, and logs it", async () => {
    const { auth, add, verifyEmailWithToken } = service()
    verifyEmailWithToken.mockResolvedValueOnce(FIRST)
    add.mockRejectedValueOnce(new Error("queue down"))

    await expect(auth.verifyEmail("the-link-token")).resolves.toBeUndefined()
    expect(Logger.prototype.error).toHaveBeenCalledWith(
      expect.objectContaining({ user_id: ADA.id }),
      "Could not queue the welcome mail"
    )
  })
})
