import { Injectable } from "@nestjs/common"
import { HealthIndicatorService } from "@nestjs/terminus"

import { ProviderAvailability } from "../modules/ai/provider-availability.js"

/** Reports presence only. An absent provider never makes readiness fail. */
@Injectable()
export class ProviderHealthIndicator {
  constructor(
    private readonly healthIndicatorService: HealthIndicatorService,
    private readonly providers: ProviderAvailability
  ) {}

  isHealthy(key = "providers") {
    return this.healthIndicatorService
      .check(key)
      .up(this.providers.keyPresence())
  }
}
