import { Global, Module } from "@nestjs/common"

import { CursorCodec } from "./cursor.js"

/**
 * `CursorCodec` for every list. Global and imported by `CoreModule`, not
 * `CommonModule`, because the services that page — `RunsService` among them
 * — are also constructed by the worker, which has no HTTP pipeline.
 */
@Global()
@Module({
  providers: [CursorCodec],
  exports: [CursorCodec],
})
export class CursorModule {}
