// Development entrypoint (`pnpm dev`): API and worker in one process, so a
// queued job is picked up without a second terminal. Production runs
// `dist/main.js` and `dist/worker.js` as separate processes.
//
// Both report `service: "dev"`, because one process has one root logger and
// labelling it `api` or `worker` would depend on which booted first.
import { startApi } from "./bootstrap/api.js"
import { startWorker } from "./bootstrap/worker.js"

await Promise.all([startApi("dev"), startWorker("dev")])
