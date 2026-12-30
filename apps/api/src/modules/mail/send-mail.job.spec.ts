import { sendMailJobSchema } from "./send-mail.job.js"

/**
 * A `send-mail` job is stored as JSON in the `bullmq` schema and may be run
 * by a later deploy than the one that wrote it, so it carries what to send —
 * the template's name and its props — and never what that renders to: the
 * worker renders at delivery, from the templates it has.
 */
describe("the send-mail job", () => {
  it("carries the recipients, the template's name and its props, never a rendered part", () => {
    expect(Object.keys(sendMailJobSchema.shape).sort()).toEqual([
      "props",
      "replyTo",
      "requestId",
      "template",
      "to",
    ])
  })

  it("survives the trip through the queue's JSON unchanged", () => {
    const job = sendMailJobSchema.parse({
      to: ["ada@example.com"],
      template: "workspace-invitation",
      props: {
        workspaceName: "Northwind",
        inviterName: "Ada Lovelace",
        role: "member",
        acceptUrl: "https://acme.test/invite/tok_abc",
        expiresAt: "2026-10-02T09:30:00.000Z",
      },
      requestId: "req_1",
    })

    expect(JSON.parse(JSON.stringify(job))).toEqual(job)
  })

  it("names a template by the registry's names only", () => {
    const job = {
      to: ["ada@example.com"],
      props: { name: "Ada" },
    }

    expect(
      sendMailJobSchema.safeParse({ ...job, template: "welcome" }).success
    ).toBe(true)
    expect(
      sendMailJobSchema.safeParse({ ...job, template: "welcome-user" }).success
    ).toBe(false)
  })
})
