import type { INestApplication } from "@nestjs/common"

/**
 * Initialises `app` and has it listen on a loopback port of its own.
 *
 * Handed a server that is not listening, supertest starts it for each
 * request and closes it again when that request ends. Requests sent one
 * after another never notice; requests sent at once do: the first to finish
 * closes the listener while the others may still wait in its accept queue —
 * longer on a busy CI runner, behind the password hashing — and those
 * connections are reset (`ECONNRESET`). A suite that sends requests at once
 * boots its app with this, and `app.close()` stops the listener as usual.
 */
export async function listening(app: INestApplication): Promise<void> {
  await app.listen(0, "127.0.0.1")
}
