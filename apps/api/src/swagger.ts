import type { INestApplication } from "@nestjs/common"
import {
  DocumentBuilder,
  type OpenAPIObject,
  SwaggerModule,
} from "@nestjs/swagger"

import {
  API_BASE_PATH,
  APP_NAME,
  DOCS_JSON_PATH,
  DOCS_PATH,
} from "./common/api.constants.js"
import { authConfig } from "./modules/auth/auth.config.js"

/**
 * The OpenAPI document: the contract the web app's types are generated from.
 *
 * Paths are rewritten relative to `API_BASE_PATH`, which is declared as the
 * server, so a generated client calls `GET /workspaces` against
 * `baseUrl = <origin>/api/v1` rather than repeating the prefix in every path.
 */
export function buildOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle(`${APP_NAME} API`)
    .setDescription(
      "Accounts and sessions, workspaces with their members and invitations, projects, an append-only audit log and scoped service tokens."
    )
    .setVersion("1.0")
    .addServer(API_BASE_PATH)
    .addCookieAuth(authConfig.cookieName, {
      type: "apiKey",
      in: "cookie",
      name: authConfig.cookieName,
      description: "Browser session issued by the auth endpoints.",
    })
    .addBearerAuth(
      {
        type: "http",
        scheme: "bearer",
        bearerFormat: "acme_tok_",
        description:
          "Workspace service token (`Bearer acme_tok_…`), scoped to `projects:read` or `projects:write`. Only the routes that declare one of those scopes accept it; the others take the session cookie or are public.",
      },
      "serviceToken"
    )
    .build()

  const document = SwaggerModule.createDocument(app, config)
  document.paths = Object.fromEntries(
    Object.entries(document.paths).map(([path, item]) => [
      path.startsWith(API_BASE_PATH) ? path.slice(API_BASE_PATH.length) : path,
      item,
    ])
  )
  return document
}

export function setupSwagger(app: INestApplication): void {
  SwaggerModule.setup(DOCS_PATH, app, buildOpenApiDocument(app), {
    jsonDocumentUrl: DOCS_JSON_PATH,
  })
}
