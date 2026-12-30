import { ID_PREFIXES, uuidToId } from "@acme/shared/types/ids"

import type { CursorCodec } from "../../common/http/cursor.js"
import type { IdempotencyRepository } from "../../common/idempotency/idempotency.repository.js"
import { ProblemException } from "../../common/problems/problem.exception.js"
import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import type { WorkspaceContext } from "../../common/tenant/workspace-context.js"
import type { ConversationRow } from "../../database/schema/index.js"
import type { AuditService } from "../audit/audit.service.js"
import type { WorkspacesService } from "../workspaces/workspaces.service.js"
import { chatConfig } from "./chat.config.js"
import type { ConversationsRepository } from "./conversations.repository.js"
import { ConversationsService } from "./conversations.service.js"
import type { MessageChunksRepository } from "./message-chunks.repository.js"
import type { MessagesRepository } from "./messages.repository.js"

/**
 * `ConversationsService` over its boundaries: the repositories, the
 * Workspace's permission check and the audit log are mocked, and each call
 * runs in a tenant scope opened on a stub transaction, as a request's does.
 * `test/conversations.e2e-spec.ts` runs the same routes against the
 * database.
 */

const WORKSPACE = "01990000-0000-7000-8000-000000000060"
const USER = "01990000-0000-7000-8000-000000000061"
const CONVERSATION = "01990000-0000-7000-8000-000000000062"

const member: WorkspaceContext = {
  requestId: "req_test",
  actor: { kind: "user", userId: USER, sessionId: "session" },
  workspaceId: WORKSPACE,
  role: "member",
}

function aRow(overrides: Partial<ConversationRow> = {}): ConversationRow {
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

function setup({
  found = aRow() as ConversationRow | null,
  inFlight = false,
} = {}) {
  const order: string[] = []
  const repository = {
    listForWorkspace: vi.fn(async () => [
      { ...aRow(), cursorAt: "2026-09-28T10:00:00.000000Z" },
    ]),
    findInWorkspace: vi.fn(async () => found),
    lockInWorkspace: vi.fn(async () => {
      order.push("lock")
      return found
    }),
    insert: vi.fn(async (values: Partial<ConversationRow>) => aRow(values)),
    update: vi.fn(async (_ws: string, _id: string, patch: object) =>
      found ? { ...found, ...patch } : null
    ),
    delete: vi.fn(async () => {
      order.push("delete")
    }),
  }
  const messages = {
    findInFlight: vi.fn(async () => {
      order.push("in-flight")
      return inFlight ? { id: "reply" } : null
    }),
    detachFromConversation: vi.fn(async () => {
      order.push("detach")
    }),
  }
  const chunks = {
    deleteForConversation: vi.fn(async () => {
      order.push("chunks")
    }),
  }
  const workspaces = { requirePermission: vi.fn(async () => "member") }
  const idempotency = {
    forgetAbout: vi.fn(async () => {
      order.push("stored-answers")
      return 0
    }),
  }
  const audit = {
    record: vi.fn(async (_tx: unknown, _entry: unknown) => {
      order.push("audit")
    }),
  }
  const cursors = {
    read: vi.fn(
      async (
        _scope: unknown,
        _page: unknown,
        fetch: (keyset: unknown) => Promise<unknown[]>
      ) => ({
        rows: await fetch({ after: undefined, take: 26 }),
        nextCursor: null,
      })
    ),
  }
  const scopes = new TenantScopes({
    transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ execute: vi.fn() }),
  } as never)
  const service = new ConversationsService(
    repository as unknown as ConversationsRepository,
    messages as unknown as MessagesRepository,
    chunks as unknown as MessageChunksRepository,
    workspaces as unknown as WorkspacesService,
    audit as unknown as AuditService,
    cursors as unknown as CursorCodec,
    idempotency as unknown as IdempotencyRepository
  )
  const inScope = <T>(fn: () => Promise<T>) =>
    scopes.run({ workspaceId: WORKSPACE }, fn)
  return {
    service,
    repository,
    messages,
    chunks,
    workspaces,
    audit,
    cursors,
    idempotency,
    inScope,
    order,
  }
}

describe("ConversationsService", () => {
  it("lists and reads with conversation:read, in the caller's workspace", async () => {
    const { service, repository, workspaces, cursors, inScope } = setup()

    const page = await inScope(() => service.list(member, { limit: 25 }))
    const one = await inScope(() => service.get(member, CONVERSATION))

    expect(page.items).toEqual([expect.objectContaining({ id: CONVERSATION })])
    expect(one).toMatchObject({ id: CONVERSATION, workspaceId: WORKSPACE })
    expect(workspaces.requirePermission).toHaveBeenNthCalledWith(
      1,
      WORKSPACE,
      USER,
      "conversation:read"
    )
    expect(workspaces.requirePermission).toHaveBeenNthCalledWith(
      2,
      WORKSPACE,
      USER,
      "conversation:read"
    )
    expect(cursors.read.mock.calls[0]![0]).toEqual(["conversations", WORKSPACE])
    expect(repository.findInWorkspace).toHaveBeenCalledWith(
      WORKSPACE,
      CONVERSATION
    )
  })

  it("answers a conversation that is not the workspace's as not found", async () => {
    const { service, inScope } = setup({ found: null })

    const calls: (() => Promise<unknown>)[] = [
      () => service.get(member, CONVERSATION),
      () => service.update(member, CONVERSATION, { title: "Renamed" }),
      () => service.remove(member, CONVERSATION),
    ]
    for (const call of calls) {
      await expect(inScope(call)).rejects.toMatchObject({ code: "not_found" })
    }
  })

  it("starts one for the caller on the default model, and records it with its id alone", async () => {
    const { service, repository, workspaces, audit, inScope } = setup()

    const created = await inScope(() => service.create(member, {}))

    expect(workspaces.requirePermission).toHaveBeenCalledWith(
      WORKSPACE,
      USER,
      "conversation:write"
    )
    expect(repository.insert).toHaveBeenCalledWith({
      workspaceId: WORKSPACE,
      title: null,
      model: chatConfig.defaultModel,
      createdBy: USER,
    })
    expect(created).toMatchObject({
      title: null,
      model: chatConfig.defaultModel,
    })
    expect(audit.record).toHaveBeenCalledTimes(1)
    expect(audit.record.mock.calls[0]![1]).toEqual({
      workspaceId: WORKSPACE,
      event: "conversation.created",
      actorType: "user",
      actorId: USER,
      payload: { conversation_id: CONVERSATION },
    })
  })

  it("starts one with the title and the model the request names, and keeps the title out of the audit log", async () => {
    const { service, repository, audit, inScope } = setup()

    await inScope(() =>
      service.create(member, {
        title: "Secret roadmap",
        model: "openai:gpt-6.2-sol",
      })
    )

    expect(repository.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "Secret roadmap",
        model: "openai:gpt-6.2-sol",
      })
    )
    expect(JSON.stringify(audit.record.mock.calls[0]![1])).not.toContain(
      "Secret"
    )
  })

  it("changes only what a patch names, and records nothing", async () => {
    const { service, repository, audit, inScope } = setup()

    await inScope(() =>
      service.update(member, CONVERSATION, { title: "Final" })
    )
    await inScope(() =>
      service.update(member, CONVERSATION, { model: "openai:gpt-6.2-sol" })
    )

    expect(repository.update).toHaveBeenNthCalledWith(
      1,
      WORKSPACE,
      CONVERSATION,
      {
        title: "Final",
      }
    )
    expect(repository.update).toHaveBeenNthCalledWith(
      2,
      WORKSPACE,
      CONVERSATION,
      {
        model: "openai:gpt-6.2-sol",
      }
    )
    expect(audit.record).not.toHaveBeenCalled()
  })

  it("deletes one under its lock: its stream events cleared and its messages detached first, then the row, the stored answers that name it, then the audit event", async () => {
    const {
      service,
      messages,
      chunks,
      repository,
      idempotency,
      audit,
      inScope,
      order,
    } = setup()

    await inScope(() => service.remove(member, CONVERSATION))

    expect(order).toEqual([
      "lock",
      "in-flight",
      "chunks",
      "detach",
      "delete",
      "stored-answers",
      "audit",
    ])
    expect(chunks.deleteForConversation).toHaveBeenCalledWith(
      WORKSPACE,
      CONVERSATION
    )
    expect(messages.detachFromConversation).toHaveBeenCalledWith(
      WORKSPACE,
      CONVERSATION
    )
    expect(repository.delete).toHaveBeenCalledWith(WORKSPACE, CONVERSATION)
    // By the id a stored answer carries: the wire's, not the row's.
    expect(idempotency.forgetAbout).toHaveBeenCalledExactlyOnceWith(
      WORKSPACE,
      uuidToId(CONVERSATION, ID_PREFIXES.conversation),
      ["id", "conversation_id"]
    )
    expect(audit.record.mock.calls[0]![1]).toMatchObject({
      event: "conversation.deleted",
      payload: { conversation_id: CONVERSATION },
    })
  })

  it("refuses to delete one while a reply is being written, and changes nothing", async () => {
    const {
      service,
      messages,
      chunks,
      repository,
      idempotency,
      audit,
      inScope,
    } = setup({ inFlight: true })

    const refused = await inScope(() =>
      service.remove(member, CONVERSATION)
    ).catch((error: unknown) => error)

    expect(refused).toBeInstanceOf(ProblemException)
    expect(refused).toMatchObject({ code: "invalid_state_transition" })
    expect(chunks.deleteForConversation).not.toHaveBeenCalled()
    expect(messages.detachFromConversation).not.toHaveBeenCalled()
    expect(repository.delete).not.toHaveBeenCalled()
    expect(idempotency.forgetAbout).not.toHaveBeenCalled()
    expect(audit.record).not.toHaveBeenCalled()
  })

  it("refuses a caller the workspace gives no such permission, before it reads or writes", async () => {
    const { service, repository, workspaces, inScope } = setup()
    workspaces.requirePermission.mockRejectedValue(
      new ProblemException("forbidden")
    )

    const calls: (() => Promise<unknown>)[] = [
      () => service.list(member, { limit: 25 }),
      () => service.get(member, CONVERSATION),
      () => service.create(member, {}),
      () => service.update(member, CONVERSATION, { title: "No" }),
      () => service.remove(member, CONVERSATION),
    ]
    for (const call of calls) {
      await expect(inScope(call)).rejects.toMatchObject({ code: "forbidden" })
    }
    for (const method of Object.values(repository)) {
      expect(method).not.toHaveBeenCalled()
    }
  })

  it("refuses a service token outright", async () => {
    const { service, workspaces, inScope } = setup()
    const token: WorkspaceContext = {
      ...member,
      actor: {
        kind: "service_token",
        tokenId: "01990000-0000-7000-8000-000000000063",
        workspaceId: WORKSPACE,
        scopes: ["projects:read"],
      },
    }

    await expect(
      inScope(() => service.create(token, {}))
    ).rejects.toMatchObject({ code: "forbidden" })
    expect(workspaces.requirePermission).not.toHaveBeenCalled()
  })
})
