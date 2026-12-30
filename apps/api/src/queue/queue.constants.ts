import { QUEUES as SHARED_QUEUES } from "@acme/shared/constants/queues"

/**
 * Every queue in the system, as `@acme/shared/constants/queues` declares
 * them — one list, so the API's producers and processors cannot spell a
 * queue the registry does not know. Add a name there, tune it in
 * `queue.config.ts`, and give it a processor registered in a
 * `*-worker.module.ts` that `worker.module.ts` imports, in one change.
 *
 * Nothing slow happens on a request thread: the HTTP API only ever produces
 * jobs.
 */
export const QUEUES = SHARED_QUEUES

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES]

export const QUEUE_NAMES: readonly QueueName[] = Object.values(QUEUES)
