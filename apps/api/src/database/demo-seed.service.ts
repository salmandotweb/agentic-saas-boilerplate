import { randomUUID } from "node:crypto"

import { Injectable } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import { TenantScopes } from "../common/tenant/tenant-scopes.js"
import { tenantDb } from "../common/tenant/tenant.storage.js"
import type { WorkspaceContext } from "../common/tenant/workspace-context.js"
import type { Env } from "../config/env.js"
import { AuditService } from "../modules/audit/audit.service.js"
import { hashPassword } from "../modules/auth/core/password.js"
import { ProjectsService } from "../modules/projects/projects.service.js"

import { demoSeedConfig as fixture } from "./demo-seed.config.js"
import { DemoSeedRepository } from "./demo-seed.repository.js"

/**
 * `pnpm db:seed`: a fictional Workspace to click through locally — an owner,
 * a member and a viewer, three Projects (one archived) and the audit events
 * they leave. Projects go through `ProjectsService`, as a request's would, so
 * the demo is what the product makes, not a shape written beside it. Run
 * again, it changes nothing; in production it refuses.
 */
@Injectable()
export class DemoSeedService {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly scopes: TenantScopes,
    private readonly repository: DemoSeedRepository,
    private readonly projects: ProjectsService,
    private readonly audit: AuditService
  ) {}

  async seed(): Promise<{ created: boolean; workspaceId: string }> {
    if (this.config.get("NODE_ENV", { infer: true }) === "production") {
      throw new Error("The demo seed is for local development only.")
    }
    const passwordHash = await hashPassword(fixture.password)
    const [owner] = fixture.people
    const scope: WorkspaceContext = {
      requestId: randomUUID(),
      actor: { kind: "user", userId: owner.id, sessionId: "demo-seed" },
      workspaceId: fixture.workspaceId,
      role: owner.role,
    }

    const created = await this.scopes.run(
      { workspaceId: fixture.workspaceId },
      async () => {
        await this.repository.lock()
        if (await this.repository.exists()) return false

        await this.repository.createPeople(passwordHash)
        await this.repository.createWorkspace()
        for (const person of fixture.people) {
          await this.audit.record(tenantDb(), {
            workspaceId: fixture.workspaceId,
            event: "member.joined",
            actorType: "user",
            actorId: person.id,
            payload: { user_id: person.id, role: person.role },
          })
        }
        for (const { name, description, ...rest } of fixture.projects) {
          const project = await this.projects.create(scope, {
            name,
            description,
          })
          if ("archived" in rest && rest.archived) {
            await this.projects.update(scope, project.id, { archived: true })
          }
        }
        await this.repository.rememberWorkspace()
        return true
      }
    )
    return { created, workspaceId: fixture.workspaceId }
  }
}
