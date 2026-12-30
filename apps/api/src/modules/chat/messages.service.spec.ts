import { Logger } from "@nestjs/common"
import type { Request, Response } from "express"

import type { CursorCodec } from "../../common/http/cursor.js"
import {
  ProblemException,
  Problems,
} from "../../common/problems/problem.exception.js"
import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { TenantStorage } from "../../common/tenant/tenant.storage.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import type {
  ConversationRow,
  MessageChunkRow,
  MessageRow,
} from "../../database/schema/index.js"
import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { requestContextMiddleware } from "../../telemetry/log-context.js"
import { getRequestId } from "../../telemetry/request-id.middleware.js"
import type { ProviderAvailability } from "../ai/provider-availability.js"
import type { WorkspacesService } from "../workspaces/workspaces.service.js"
import { chatConfig } from "./chat.config.js"
import type { ConversationsRepository } from "./conversations.repository.js"
import { REPLY_FAILURES } from "./core/reply-outcome.js"
import type { MessageChunksRepository } from "./message-chunks.repository.js"
import type { MessagesRepository } from "./messages.repository.js"
import { type ChatQueue, MessagesService } from "./messages.service.js"
import { REPLY_JOB } from "./reply.job.js"

/**
 * `MessagesService` over its boundaries: the repositories, the Workspace's
 * permission and plan checks, the provider signal and the `chat` queue are
 * mocked, and the tenant scope is opened on a stub transaction, as
 * `TenantScopes`' own spec does, so a job is seen reaching the queue only
 * once the scope commits (architecture 06 § Invariants).
 * `test/chat-messages.e2e-spec.ts` runs the same routes against the
 * database, where the locks and the month's count are real.
 */

const WORKSPACE = "01990000-0000-7000-8000-000000000070"
const USER = "01990000-0000-7000-8000-000000000071"
const CONVERSATION = "01990000-0000-7000-8000-000000000072"
const MESSAGE = "01990000-0000-7000-8000-000000000073"
const REPLY = "01990000-0000-7000-8000-000000000074"
const NEXT_REPLY = "01990000-0000-7000-8000-000000000075"

const member: WorkspaceContext = {
  requestId: "req_test",
  actor: { kind: "user", userId: USER, sessionId: "session" },
  workspaceId: WORKSPACE,
  role: "member",
}

function aConversation(
  overrides: Partial<ConversationRow> = {}
): ConversationRow {
  return {
    id: CONVERSATION,
    workspaceId: WORKSPACE,
    title: null,
    model: chatConfig.defaultModel,
    createdBy: USER,
    createdAt: new Date("2026-09-28T10:00:00.000Z"),
    updatedAt: new Date("2026-09-28T10:00:00.000Z"),
    ...overrides,
  }
}

function aMessage(overrides: Partial<MessageRow> = {}): MessageRow {
  return {
    id: MESSAGE,
    workspaceId: WORKSPACE,
    conversationId: CONVERSATION,
    role: "user",
    state: "completed",
    parts: [{ type: "text", text: "Which projects are active?" }],
    model: null,
    failure: null,
    inputTokens: null,
    outputTokens: null,
    replyTo: null,
    createdBy: USER,
    cancelRequestedAt: null,
    supersededAt: null,
    createdAt: new Date("2026-09-28T10:00:00.000Z"),
    completedAt: new Date("2026-09-28T10:00:00.000Z"),
    ...overrides,
  }
}

function aReply(overrides: Partial<MessageRow> = {}): MessageRow {
  return aMessage({
    id: REPLY,
    role: "assistant",
    state: "queued",
    parts: [],
    model: chatConfig.defaultModel,
    replyTo: MESSAGE,
    completedAt: null,
    ...overrides,
  })
}

/** One stored event of the reply's stream, as `message_chunks` holds it. */
function storedEvent(
  seq: number,
  kind: MessageChunkRow["kind"],
  payload: Record<string, unknown>
): MessageChunkRow {
  return {
    id: `chunk-${seq}`,
    workspaceId: WORKSPACE,
    messageId: REPLY,
    seq,
    kind,
    payload,
    createdAt: new Date("2026-09-28T10:00:00.000Z"),
  }
}

function setup({
  conversation = aConversation() as ConversationRow | null,
  found = null as MessageRow | null,
  inFlight = false,
  configured = true,
  unanswered = false,
  left = [] as MessageChunkRow[],
} = {}) {
  const order: string[] = []
  /** The Workspace of the scope each `settleQueued` ran in. */
  const settledIn: (string | undefined)[] = []
  const repository = {
    listForConversation: vi.fn(async () => [
      { ...aMessage(), cursorAt: "2026-09-28T10:00:00.000000Z" },
      { ...aReply(), cursorAt: "2026-09-28T10:00:00.000001Z" },
    ]),
    findInWorkspace: vi.fn(async (): Promise<MessageRow | null> => found),
    findInFlight: vi.fn(async () => {
      order.push("in-flight")
      return inFlight ? aReply() : null
    }),
    lastInConversation: vi.fn(async (): Promise<MessageRow | null> => found),
    countRepliesThisMonth: vi.fn(async () => 7),
    insert: vi.fn(async (values: Partial<MessageRow>) =>
      aReply({ id: NEXT_REPLY, ...values })
    ),
    insertSent: vi.fn(async (values: Partial<MessageRow>) => {
      order.push("message")
      return aMessage(values)
    }),
    insertReplyAfter: vi.fn(async (values: Partial<MessageRow>) => {
      order.push("reply")
      return aReply(values)
    }),
    settleQueued: vi.fn(
      async (
        _ws: string,
        _id: string,
        state: "cancelled" | "failed",
        failure: string | null
      ): Promise<MessageRow | null> => {
        settledIn.push(TenantStorage.current()?.workspaceId)
        return found?.state === "queued" || state === "failed"
          ? aReply({ state, failure, completedAt: new Date() })
          : null
      }
    ),
    requestCancel: vi.fn(async (): Promise<MessageRow | null> =>
      found?.state === "streaming"
        ? { ...found, cancelRequestedAt: new Date() }
        : null
    ),
    supersede: vi.fn(async () => {
      order.push("supersede")
    }),
    lockUnansweredStop: vi.fn(async (): Promise<MessageRow | null> => {
      order.push("hold")
      return unanswered ? found : null
    }),
    settle: vi.fn(
      async (
        _ws: string,
        _id: string,
        outcome: Partial<MessageRow>
      ): Promise<MessageRow | null> => {
        order.push("settle")
        return found ? { ...found, ...outcome, completedAt: new Date() } : null
      }
    ),
  }
  const chunks = {
    listAfter: vi.fn(async (): Promise<MessageChunkRow[]> => []),
    listForMessage: vi.fn(async (): Promise<MessageChunkRow[]> => {
      order.push("stream")
      return left
    }),
    deleteForMessage: vi.fn(async () => {
      order.push("clear")
    }),
  }
  const conversations = {
    findInWorkspace: vi.fn(async () => conversation),
    lockInWorkspace: vi.fn(async () => {
      order.push("lock")
      return conversation
    }),
    touch: vi.fn(async () => {
      order.push("touch")
    }),
  }
  const workspaces = {
    requirePermission: vi.fn(async () => "member"),
    assertWithinPlan: vi.fn(
      async (
        _workspaceId: string,
        _key: string,
        count: () => Promise<number>
      ) => {
        order.push("plan")
        await count()
      }
    ),
  }
  const providers = {
    isConfigured: vi.fn(() => {
      order.push("provider")
      return configured
    }),
  }
  const cursors = {
    read: vi.fn(
      async (
        _scope: unknown,
        _page: unknown,
        fetch: (keyset: unknown) => Promise<unknown[]>
      ) => ({
        rows: await fetch({ after: undefined, take: 51 }),
        nextCursor: null,
      })
    ),
  }
  const add = vi.fn(async () => undefined)
  const scopes = new TenantScopes({
    transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ execute: vi.fn() }),
  } as never)
  const service = new MessagesService(
    repository as unknown as MessagesRepository,
    chunks as unknown as MessageChunksRepository,
    conversations as unknown as ConversationsRepository,
    workspaces as unknown as WorkspacesService,
    providers as unknown as ProviderAvailability,
    cursors as unknown as CursorCodec,
    scopes,
    { add } as unknown as ChatQueue
  )
  const inScope = <T>(fn: () => Promise<T>) =>
    scopes.run({ workspaceId: WORKSPACE }, fn)
  return {
    service,
    repository,
    chunks,
    conversations,
    workspaces,
    providers,
    cursors,
    add,
    scopes,
    inScope,
    order,
    settledIn,
  }
}

/** Runs `fn` as a request would, inside the request's log context. */
async function inRequest<T>(fn: () => Promise<T>): Promise<string> {
  const request = {} as Request
  await new Promise<void>((resolve, reject) => {
    requestContextMiddleware(request, {} as Response, () => {
      fn().then(() => resolve(), reject)
    })
  })
  return getRequestId(request)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe("MessagesService.send", () => {
  it("writes the message and its queued reply, titles the conversation, and queues the reply once the scope commits", async () => {
    const {
      service,
      repository,
      conversations,
      workspaces,
      add,
      scopes,
      order,
    } = setup()
    let queuedInside = -1

    const requestId = await inRequest(() =>
      scopes.run({ workspaceId: WORKSPACE }, async () => {
        const sent = await service.send(
          member,
          CONVERSATION,
          "Which projects are active?\nAnd which were archived?"
        )
        queuedInside = add.mock.calls.length
        expect(sent.message).toMatchObject({ id: MESSAGE, role: "user" })
        expect(sent.reply).toMatchObject({ id: REPLY, state: "queued" })
      })
    )

    expect(workspaces.requirePermission).toHaveBeenCalledWith(
      WORKSPACE,
      USER,
      "conversation:write"
    )
    // Held, checked, then written: the checks come before any row.
    expect(order).toEqual([
      "lock",
      "in-flight",
      "provider",
      "plan",
      "message",
      "reply",
      "touch",
    ])
    expect(workspaces.assertWithinPlan).toHaveBeenCalledWith(
      WORKSPACE,
      "chatMessagesPerMonth",
      expect.any(Function)
    )
    expect(repository.countRepliesThisMonth).toHaveBeenCalledWith(WORKSPACE)
    expect(repository.insertSent).toHaveBeenCalledWith({
      workspaceId: WORKSPACE,
      conversationId: CONVERSATION,
      parts: [
        {
          type: "text",
          text: "Which projects are active?\nAnd which were archived?",
        },
      ],
      createdBy: USER,
    })
    expect(repository.insertReplyAfter).toHaveBeenCalledWith({
      workspaceId: WORKSPACE,
      conversationId: CONVERSATION,
      role: "assistant",
      state: "queued",
      model: chatConfig.defaultModel,
      replyTo: MESSAGE,
      createdBy: USER,
    })
    expect(conversations.touch).toHaveBeenCalledWith(
      WORKSPACE,
      CONVERSATION,
      "Which projects are active?"
    )
    expect(queuedInside).toBe(0)
    expect(add).toHaveBeenCalledTimes(1)
    expect(add).toHaveBeenCalledWith(
      REPLY_JOB,
      { workspaceId: WORKSPACE, messageId: REPLY, requestId },
      { ...queueConfig.jobOptions[QUEUES.CHAT], jobId: `reply/${REPLY}` }
    )
  })

  it("runs the reply on the conversation's model, not on anything the request says", async () => {
    const { service, repository, inScope } = setup({
      conversation: aConversation({ model: "openai:gpt-6.2-sol" }),
    })

    await inScope(() => service.send(member, CONVERSATION, "Hi"))

    expect(repository.insertReplyAfter).toHaveBeenCalledWith(
      expect.objectContaining({ model: "openai:gpt-6.2-sol" })
    )
  })

  it("answers a conversation that is not the workspace's as not found, and writes nothing", async () => {
    const { service, repository, add, inScope } = setup({ conversation: null })

    await expect(
      inScope(() => service.send(member, CONVERSATION, "Hi"))
    ).rejects.toMatchObject({ code: "not_found" })
    expect(repository.insertSent).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
  })

  it("refuses while a reply is being written, before it asks about the provider or the plan", async () => {
    const { service, repository, workspaces, add, inScope, order } = setup({
      inFlight: true,
    })

    await expect(
      inScope(() => service.send(member, CONVERSATION, "Hi"))
    ).rejects.toMatchObject({
      code: "invalid_state_transition",
      detail: expect.stringContaining("then send another message"),
    })
    expect(order).toEqual(["lock", "in-flight"])
    expect(workspaces.assertWithinPlan).not.toHaveBeenCalled()
    expect(repository.insertSent).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
  })

  it("refuses a model no worker of this deployment could run, before the plan is counted", async () => {
    const { service, repository, workspaces, add, inScope } = setup({
      configured: false,
    })

    await expect(
      inScope(() => service.send(member, CONVERSATION, "Hi"))
    ).rejects.toMatchObject({ code: "provider_unavailable" })
    expect(workspaces.assertWithinPlan).not.toHaveBeenCalled()
    expect(repository.insertSent).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
  })

  it("refuses a conversation whose stored model is not a binding at all", async () => {
    const { service, providers, inScope } = setup({
      conversation: aConversation({ model: "not-a-binding" }),
    })

    await expect(
      inScope(() => service.send(member, CONVERSATION, "Hi"))
    ).rejects.toMatchObject({ code: "provider_unavailable" })
    expect(providers.isConfigured).not.toHaveBeenCalled()
  })

  it("refuses past the month's allowance, and writes nothing", async () => {
    const { service, repository, workspaces, add, inScope } = setup()
    workspaces.assertWithinPlan.mockRejectedValue(
      Problems.forbidden("Over the allowance.")
    )

    await expect(
      inScope(() => service.send(member, CONVERSATION, "Hi"))
    ).rejects.toBeInstanceOf(ProblemException)
    expect(repository.insertSent).not.toHaveBeenCalled()
    expect(repository.insertReplyAfter).not.toHaveBeenCalled()
    expect(add).not.toHaveBeenCalled()
  })

  it("queues nothing when the request's transaction rolls back", async () => {
    const { service, add, scopes } = setup()

    await expect(
      scopes.run({ workspaceId: WORKSPACE }, async () => {
        await service.send(member, CONVERSATION, "Hi")
        throw new Error("a later statement failed")
      })
    ).rejects.toThrow("a later statement failed")
    expect(add).not.toHaveBeenCalled()
  })

  it("fails the reply at once, in a scope of its own, when its job cannot be queued", async () => {
    const { service, repository, add, inScope, settledIn } = setup()
    vi.spyOn(Logger.prototype, "error").mockImplementation(() => undefined)
    add.mockRejectedValueOnce(new Error("queue unavailable"))

    // The rows had committed before the enqueue failed: the request stands.
    await inScope(() => service.send(member, CONVERSATION, "Hi"))

    expect(repository.settleQueued).toHaveBeenCalledWith(
      WORKSPACE,
      REPLY,
      "failed",
      REPLY_FAILURES.notStarted
    )
    expect(settledIn).toEqual([WORKSPACE])
  })
})

describe("MessagesService.cancel", () => {
  it("cancels a queued reply at once", async () => {
    const { service, repository, workspaces, inScope } = setup({
      found: aReply(),
    })

    const stopped = await inScope(() => service.cancel(member, REPLY))

    expect(workspaces.requirePermission).toHaveBeenCalledWith(
      WORKSPACE,
      USER,
      "conversation:write"
    )
    expect(stopped).toMatchObject({ id: REPLY, state: "cancelled" })
    expect(repository.settleQueued).toHaveBeenCalledWith(
      WORKSPACE,
      REPLY,
      "cancelled",
      null
    )
    expect(repository.requestCancel).not.toHaveBeenCalled()
  })

  it("marks a reply a worker is writing, for the worker to settle", async () => {
    const { service, repository, inScope } = setup({
      found: aReply({ state: "streaming" }),
    })

    const asked = await inScope(() => service.cancel(member, REPLY))

    expect(asked).toMatchObject({ id: REPLY, state: "streaming" })
    expect(repository.requestCancel).toHaveBeenCalledWith(WORKSPACE, REPLY)
    expect(repository.lockUnansweredStop).toHaveBeenCalledWith(
      WORKSPACE,
      REPLY,
      chatConfig.stopGraceMs
    )
    expect(repository.settle).not.toHaveBeenCalled()
  })

  it("settles a reply whose earlier stop no worker answered: cancelled, with what its stream held, its events cleared", async () => {
    const { service, repository, chunks, inScope, order } = setup({
      found: aReply({
        state: "streaming",
        cancelRequestedAt: new Date("2026-09-28T10:00:05.000Z"),
      }),
      unanswered: true,
      left: [
        storedEvent(1, "text", { delta: "Two are " }),
        storedEvent(2, "text", { delta: "active." }),
        storedEvent(3, "tool_call", {
          id: "call-1",
          name: "list_projects",
          title: "Looked up projects",
          input: {},
        }),
      ],
    })

    const stopped = await inScope(() => service.cancel(member, REPLY))

    expect(stopped).toMatchObject({
      id: REPLY,
      state: "cancelled",
      failure: null,
      parts: [
        { type: "text", text: "Two are active." },
        { type: "tool_call", id: "call-1", state: "failed" },
      ],
    })
    expect(order).toEqual(["hold", "stream", "settle", "clear"])
    expect(chunks.deleteForMessage).toHaveBeenCalledWith(WORKSPACE, REPLY)
    expect(repository.requestCancel).not.toHaveBeenCalled()
  })

  it.each(["completed", "failed", "cancelled"] as const)(
    "returns a reply that is already %s as it is, and writes nothing",
    async (state) => {
      const { service, repository, inScope } = setup({
        found: aReply({ state, completedAt: new Date() }),
      })

      const stopped = await inScope(() => service.cancel(member, REPLY))

      expect(stopped.state).toBe(state)
      expect(repository.settleQueued).not.toHaveBeenCalled()
      expect(repository.requestCancel).not.toHaveBeenCalled()
    }
  )

  it("reads the reply again when it settled between the read and the write", async () => {
    const { service, repository, inScope } = setup({
      found: aReply({ state: "streaming" }),
    })
    repository.requestCancel.mockResolvedValueOnce(null)
    repository.findInWorkspace
      .mockResolvedValueOnce(aReply({ state: "streaming" }))
      .mockResolvedValueOnce(aReply({ state: "completed" }))

    const stopped = await inScope(() => service.cancel(member, REPLY))

    expect(stopped.state).toBe("completed")
  })

  it("refuses a member's own message, an unknown one, and a reply whose conversation is gone", async () => {
    const mine = setup({ found: aMessage() })
    await expect(
      mine.inScope(() => mine.service.cancel(member, MESSAGE))
    ).rejects.toMatchObject({ code: "invalid_state_transition" })

    const unknown = setup({ found: null })
    await expect(
      unknown.inScope(() => unknown.service.cancel(member, REPLY))
    ).rejects.toMatchObject({ code: "not_found" })

    const orphan = setup({ found: aReply({ conversationId: null }) })
    await expect(
      orphan.inScope(() => orphan.service.cancel(member, REPLY))
    ).rejects.toMatchObject({ code: "not_found" })
  })
})

describe("MessagesService.retry", () => {
  it.each(["failed", "cancelled"] as const)(
    "replaces the last reply, %s, with a new queued one for the member who asked",
    async (state) => {
      const { service, repository, conversations, add, inScope, order } = setup(
        {
          found: aReply({ state, createdBy: "someone-else" }),
        }
      )

      const next = await inScope(() => service.retry(member, REPLY))

      expect(order).toEqual([
        "lock",
        "in-flight",
        "provider",
        "plan",
        "supersede",
        "touch",
      ])
      expect(repository.supersede).toHaveBeenCalledWith(WORKSPACE, REPLY)
      expect(repository.insert).toHaveBeenCalledWith({
        workspaceId: WORKSPACE,
        conversationId: CONVERSATION,
        role: "assistant",
        state: "queued",
        model: chatConfig.defaultModel,
        replyTo: MESSAGE,
        createdBy: USER,
      })
      expect(next).toMatchObject({ id: NEXT_REPLY, state: "queued" })
      // A retry is activity, and names no new title.
      expect(conversations.touch).toHaveBeenCalledWith(
        WORKSPACE,
        CONVERSATION,
        null
      )
      expect(add).toHaveBeenCalledWith(
        REPLY_JOB,
        expect.objectContaining({ messageId: NEXT_REPLY }),
        expect.objectContaining({ jobId: `reply/${NEXT_REPLY}` })
      )
    }
  )

  it("refuses a reply that finished, and one that is no longer the conversation's last", async () => {
    const finished = setup({ found: aReply({ state: "completed" }) })
    await expect(
      finished.inScope(() => finished.service.retry(member, REPLY))
    ).rejects.toMatchObject({ code: "invalid_state_transition" })
    expect(finished.repository.supersede).not.toHaveBeenCalled()

    const earlier = setup({ found: aReply({ state: "failed" }) })
    earlier.repository.lastInConversation.mockResolvedValue(
      aMessage({ id: "a-later-message" })
    )
    await expect(
      earlier.inScope(() => earlier.service.retry(member, REPLY))
    ).rejects.toMatchObject({
      code: "invalid_state_transition",
      detail: expect.stringContaining("last reply"),
    })
    expect(earlier.repository.supersede).not.toHaveBeenCalled()
    expect(earlier.add).not.toHaveBeenCalled()
  })

  it("refuses while a reply is being written, a member's own message and an unknown one", async () => {
    const writing = setup({
      found: aReply({ state: "failed" }),
      inFlight: true,
    })
    await expect(
      writing.inScope(() => writing.service.retry(member, REPLY))
    ).rejects.toMatchObject({
      code: "invalid_state_transition",
      detail: expect.stringContaining("then try again"),
    })

    const mine = setup({ found: aMessage() })
    await expect(
      mine.inScope(() => mine.service.retry(member, MESSAGE))
    ).rejects.toMatchObject({
      code: "invalid_state_transition",
      detail: "Only a reply can be stopped or tried again.",
    })
    expect(mine.conversations.lockInWorkspace).not.toHaveBeenCalled()

    const unknown = setup({ found: null })
    await expect(
      unknown.inScope(() => unknown.service.retry(member, REPLY))
    ).rejects.toMatchObject({ code: "not_found" })
  })

  it("checks the provider and the month's allowance as a send does, and replaces nothing when either refuses", async () => {
    const unavailable = setup({
      found: aReply({ state: "failed" }),
      configured: false,
    })
    await expect(
      unavailable.inScope(() => unavailable.service.retry(member, REPLY))
    ).rejects.toMatchObject({ code: "provider_unavailable" })
    expect(unavailable.repository.supersede).not.toHaveBeenCalled()

    const over = setup({ found: aReply({ state: "failed" }) })
    over.workspaces.assertWithinPlan.mockRejectedValue(
      Problems.forbidden("Over the allowance.")
    )
    await expect(
      over.inScope(() => over.service.retry(member, REPLY))
    ).rejects.toBeInstanceOf(ProblemException)
    expect(over.repository.supersede).not.toHaveBeenCalled()
    expect(over.repository.insert).not.toHaveBeenCalled()
    expect(over.add).not.toHaveBeenCalled()
  })
})

describe("MessagesService reads", () => {
  it("lists a conversation's messages with conversation:read, oldest first as the repository gives them", async () => {
    const { service, repository, workspaces, cursors, inScope } = setup()

    const page = await inScope(() =>
      service.list(member, CONVERSATION, { limit: 50 })
    )

    expect(workspaces.requirePermission).toHaveBeenCalledWith(
      WORKSPACE,
      USER,
      "conversation:read"
    )
    expect(cursors.read.mock.calls[0]![0]).toEqual([
      "messages",
      WORKSPACE,
      CONVERSATION,
    ])
    expect(repository.listForConversation).toHaveBeenCalledWith(
      WORKSPACE,
      CONVERSATION,
      { after: undefined, take: 51 }
    )
    expect(page.items.map((item) => item.id)).toEqual([MESSAGE, REPLY])
  })

  it("answers the messages of a conversation that is not the workspace's as not found", async () => {
    const { service, repository, inScope } = setup({ conversation: null })

    await expect(
      inScope(() => service.list(member, CONVERSATION, { limit: 50 }))
    ).rejects.toMatchObject({ code: "not_found" })
    expect(repository.listForConversation).not.toHaveBeenCalled()
  })

  it("reads one message, and answers one whose conversation was deleted as not found", async () => {
    const kept = setup({ found: aReply({ state: "completed" }) })
    await expect(
      kept.inScope(() => kept.service.get(member, REPLY))
    ).resolves.toMatchObject({ id: REPLY, conversationId: CONVERSATION })

    const orphan = setup({ found: aReply({ conversationId: null }) })
    await expect(
      orphan.inScope(() => orphan.service.get(member, REPLY))
    ).rejects.toMatchObject({ code: "not_found" })
  })
})

describe("MessagesService.readStream", () => {
  const event = (seq: number): MessageChunkRow =>
    ({
      id: `chunk-${seq}`,
      workspaceId: WORKSPACE,
      messageId: REPLY,
      seq,
      kind: "text",
      payload: { delta: `word ${seq}` },
      createdAt: new Date("2026-09-28T10:00:00.000Z"),
    }) as MessageChunkRow

  it("reads the events past a position in a short scope of its own, re-checking the reader each time", async () => {
    const { service, repository, chunks, workspaces } = setup({
      found: aReply({ state: "streaming" }),
    })
    const readIn: (string | undefined)[] = []
    chunks.listAfter.mockImplementation(async () => {
      readIn.push(TenantStorage.current()?.workspaceId)
      return [event(4), event(5)]
    })

    // No scope is open: a stream holds none between its reads.
    const batch = await service.readStream(member, REPLY, 3)

    expect(batch).toEqual({ chunks: [event(4), event(5)], done: null })
    expect(chunks.listAfter).toHaveBeenCalledWith(
      WORKSPACE,
      REPLY,
      3,
      chatConfig.stream.batch
    )
    expect(readIn).toEqual([WORKSPACE])
    expect(TenantStorage.current()).toBeUndefined()
    expect(workspaces.requirePermission).toHaveBeenCalledWith(
      WORKSPACE,
      USER,
      "conversation:read"
    )
    expect(repository.findInWorkspace).toHaveBeenCalledWith(WORKSPACE, REPLY)
  })

  it.each(["completed", "failed", "cancelled"] as const)(
    "ends with the message once it is %s, and reads no events",
    async (state) => {
      const { service, chunks } = setup({
        found: aReply({ state, completedAt: new Date() }),
      })

      const batch = await service.readStream(member, REPLY, 0)

      expect(batch.chunks).toEqual([])
      expect(batch.done).toMatchObject({ id: REPLY, state })
      expect(chunks.listAfter).not.toHaveBeenCalled()
    }
  )

  it("ends the stream with a reply whose stop went unanswered, settling it in the read that finds it", async () => {
    const { service, repository, chunks } = setup({
      found: aReply({
        state: "streaming",
        cancelRequestedAt: new Date("2026-09-28T10:00:05.000Z"),
      }),
      unanswered: true,
      left: [storedEvent(1, "text", { delta: "Half an answer" })],
    })
    const settledIn: (string | undefined)[] = []
    repository.settle.mockImplementationOnce(async (_ws, _id, outcome) => {
      settledIn.push(TenantStorage.current()?.workspaceId)
      return aReply({ ...outcome, completedAt: new Date() })
    })

    const batch = await service.readStream(member, REPLY, 1)

    expect(batch.chunks).toEqual([])
    expect(batch.done).toMatchObject({
      id: REPLY,
      state: "cancelled",
      parts: [{ type: "text", text: "Half an answer" }],
    })
    expect(settledIn).toEqual([WORKSPACE])
    expect(chunks.deleteForMessage).toHaveBeenCalledWith(WORKSPACE, REPLY)
    expect(chunks.listAfter).not.toHaveBeenCalled()
  })

  it("keeps relaying while a stop is within its grace, and asks about one only once a stop was asked", async () => {
    const asked = setup({
      found: aReply({
        state: "streaming",
        cancelRequestedAt: new Date("2026-09-28T10:00:05.000Z"),
      }),
    })

    expect(await asked.service.readStream(member, REPLY, 0)).toEqual({
      chunks: [],
      done: null,
    })
    expect(asked.repository.lockUnansweredStop).toHaveBeenCalledWith(
      WORKSPACE,
      REPLY,
      chatConfig.stopGraceMs
    )
    expect(asked.repository.settle).not.toHaveBeenCalled()

    const writing = setup({ found: aReply({ state: "streaming" }) })

    await writing.service.readStream(member, REPLY, 0)

    expect(writing.repository.lockUnansweredStop).not.toHaveBeenCalled()
  })

  it("ends a member's own message at once: it was settled as it was stored", async () => {
    const { service } = setup({ found: aMessage() })

    expect((await service.readStream(member, MESSAGE, 0)).done).toMatchObject({
      id: MESSAGE,
      role: "user",
    })
  })

  it("refuses a reader who has lost access, an unknown message and one whose conversation is gone", async () => {
    const removed = setup({ found: aReply({ state: "streaming" }) })
    removed.workspaces.requirePermission.mockRejectedValue(
      Problems.notFound("Workspace not found.")
    )
    await expect(
      removed.service.readStream(member, REPLY, 0)
    ).rejects.toMatchObject({ code: "not_found" })
    expect(removed.chunks.listAfter).not.toHaveBeenCalled()

    const unknown = setup({ found: null })
    await expect(
      unknown.service.readStream(member, REPLY, 0)
    ).rejects.toMatchObject({ code: "not_found" })

    const orphan = setup({ found: aReply({ conversationId: null }) })
    await expect(
      orphan.service.readStream(member, REPLY, 0)
    ).rejects.toMatchObject({ code: "not_found" })
  })
})
