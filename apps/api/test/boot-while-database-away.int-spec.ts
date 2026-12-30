import { createServer, connect, type Server } from "node:net"
import { setTimeout as sleep } from "node:timers/promises"

import { getQueueToken } from "@nestjs/bullmq"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import type { Queue } from "bullmq"

import { type Env, validateEnv } from "../src/config/env.js"
import { CoreModule } from "../src/core.module.js"
import { QUEUES } from "../src/queue/queue.constants.js"

/**
 * A process that starts while PostgreSQL is restarting. The boot waits for
 * the database (`awaitRuntimeRole`) where it used to exit on the first
 * refused connection, and it builds its queues only afterwards
 * (`DATABASE_READY`, `queue.module.ts`): BullMQ's PostgreSQL connection keeps
 * its first failed connection for good, so a queue built during the outage
 * would refuse every job in a process that had otherwise come up.
 *
 * The database is "away" as a port nothing listens on, and "back" when that
 * port starts forwarding to this worker's real PostgreSQL.
 */

/** A port nothing listens on: bound, read and let go. */
async function aClosedPort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  await new Promise((resolve) => server.close(resolve))
  return typeof address === "object" && address ? address.port : 0
}

/** Forwards `port` on this machine to the server `target` names. */
async function forward(port: number, target: URL): Promise<Server> {
  const proxy = createServer((socket) => {
    const upstream = connect(Number(target.port), target.hostname)
    socket.pipe(upstream)
    upstream.pipe(socket)
    socket.on("error", () => upstream.destroy())
    upstream.on("error", () => socket.destroy())
  })
  await new Promise<void>((resolve) => proxy.listen(port, "127.0.0.1", resolve))
  return proxy
}

it("boots through a PostgreSQL that is away, with queues that work once it is back", async () => {
  const real = new URL(process.env.DATABASE_URL!)
  const port = await aClosedPort()
  const away = new URL(real)
  away.hostname = "127.0.0.1"
  away.port = String(port)
  const config = new ConfigService<Env, true>(
    validateEnv({ ...process.env, DATABASE_URL: away.toString() })
  )

  const booting = Test.createTestingModule({ imports: [CoreModule] })
    .overrideProvider(ConfigService)
    .useValue(config)
    .compile()
  // Long enough for the first connection to be refused, well inside the
  // boot window.
  await sleep(500)
  const proxy = await forward(port, real)
  const core = await booting
  try {
    await core.init()
    const queue = core.get<Queue>(getQueueToken(QUEUES.MAIL), {
      strict: false,
    })
    await expect(queue.getJobCounts("waiting")).resolves.toEqual({
      waiting: expect.any(Number),
    })
  } finally {
    await core.close()
    await new Promise((resolve) => proxy.close(resolve))
  }
}, 30_000)
