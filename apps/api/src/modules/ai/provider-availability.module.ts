import { Module } from "@nestjs/common"

import { ProviderAvailability } from "./provider-availability.js"

@Module({
  providers: [ProviderAvailability],
  exports: [ProviderAvailability],
})
export class ProviderAvailabilityModule {}
