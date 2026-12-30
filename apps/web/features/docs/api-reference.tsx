import { formatCount } from "@acme/ui/lib/format"
import openApiDocument from "../../../api/openapi.json"
import Link from "next/link"
import { docsPath } from "@/lib/routes"

import { DOCS_LINK_CLASS } from "./doc-link"

type ApiSchema = {
  $ref?: string
  type?: string | string[]
  format?: string
  description?: string
  properties?: Record<string, ApiSchema>
  required?: string[]
  items?: ApiSchema
  anyOf?: ApiSchema[]
  oneOf?: ApiSchema[]
  allOf?: ApiSchema[]
  enum?: unknown[]
  nullable?: boolean
  example?: unknown
  default?: unknown
  minimum?: number
  maximum?: number
}
type ApiContent = Record<string, { schema?: ApiSchema }>
type ApiOperation = {
  summary?: string
  description?: string
  tags?: string[]
  security?: Record<string, string[]>[]
  parameters?: {
    name: string
    in: string
    description?: string
    required?: boolean
    schema?: ApiSchema
  }[]
  requestBody?: { required?: boolean; content?: ApiContent }
  responses: Record<string, { description?: string; content?: ApiContent }>
}

const summaryClass =
  "cursor-pointer rounded-md p-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
const schemas: Record<string, ApiSchema> = openApiDocument.components.schemas
const operations = Object.entries(openApiDocument.paths).flatMap(
  ([path, methods]) =>
    Object.entries(methods)
      .filter(([, operation]) => "responses" in operation)
      .map(([method, operation]) => ({
        path,
        method,
        operation: operation as ApiOperation,
      }))
)
const tags = [
  ...new Set(
    operations.flatMap(({ operation }) => operation.tags ?? ["General"])
  ),
]

/**
 * A schema's type as the reference prints it. Some parameters declare only
 * an example, a default or a range, so their type is read off those rather
 * than shown as the "object" an untyped schema would suggest.
 */
function typeName(schema: ApiSchema): string {
  if (schema.type)
    return Array.isArray(schema.type) ? schema.type.join(" | ") : schema.type
  if (schema.properties) return "object"
  const sample = schema.example ?? schema.default
  if (typeof sample === "string" || typeof sample === "boolean")
    return typeof sample
  if (
    typeof sample === "number" ||
    schema.minimum !== undefined ||
    schema.maximum !== undefined
  )
    return "number"
  return "any"
}

function schemaName(reference: string) {
  return reference.startsWith("#/components/schemas/")
    ? reference.slice("#/components/schemas/".length)
    : undefined
}

/** References remain links rather than recursive expansion, including cyclic schemas. */
function SchemaType({ schema }: { schema?: ApiSchema }) {
  if (!schema) return <span>Unspecified</span>
  if (schema.$ref) {
    const name = schemaName(schema.$ref)
    return name && name in schemas ? (
      <a href={`#schema-${name}`} className={DOCS_LINK_CLASS}>
        {name}
      </a>
    ) : (
      <span>{schema.$ref}</span>
    )
  }
  const choices = schema.oneOf ?? schema.anyOf ?? schema.allOf
  if (choices)
    return (
      <>
        {choices.map((choice, index) => (
          <span key={index}>
            {index > 0 ? (schema.allOf ? " & " : " | ") : null}
            <SchemaType schema={choice} />
          </span>
        ))}
      </>
    )
  if (schema.type === "array")
    return (
      <>
        <SchemaType schema={schema.items} />
        []
      </>
    )
  return (
    <>
      {typeName(schema)}
      {schema.format ? ` (${schema.format})` : null}
      {schema.nullable ? " | null" : null}
    </>
  )
}

function SchemaLinks({ value }: { value: unknown }) {
  const references = new Set<string>()
  function visit(node: unknown) {
    if (!node || typeof node !== "object") return
    if ("$ref" in node && typeof node.$ref === "string") {
      const name = schemaName(node.$ref)
      if (name && name in schemas) references.add(name)
    }
    for (const child of Object.values(node)) visit(child)
  }
  visit(value)
  if (!references.size) return null
  return (
    <p className="flex flex-wrap gap-x-3 gap-y-1 type-code">
      <span className="text-muted-foreground">Schemas:</span>
      {[...references].map((name) => (
        <a key={name} href={`#schema-${name}`} className={DOCS_LINK_CLASS}>
          {name}
        </a>
      ))}
    </p>
  )
}

function SchemaDetails({ schema }: { schema: ApiSchema }) {
  return (
    <div className="min-w-0 space-y-3">
      <p className="type-code">
        <SchemaType schema={schema} />
      </p>
      {schema.description ? (
        <p className="type-body text-muted-foreground">{schema.description}</p>
      ) : null}
      {schema.properties ? (
        <dl className="divide-y divide-border">
          {Object.entries(schema.properties).map(([name, property]) => (
            <div key={name} className="space-y-1 py-3 first:pt-0 last:pb-0">
              <dt className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <code className="type-code break-all">{name}</code>
                <span className="type-label text-muted-foreground">
                  {schema.required?.includes(name) ? "Required" : "Optional"}
                </span>
              </dt>
              <dd className="space-y-1">
                <p className="type-code break-words text-muted-foreground">
                  <SchemaType schema={property} />
                </p>
                {property.description ? (
                  <p className="type-body text-muted-foreground">
                    {property.description}
                  </p>
                ) : null}
                {property.enum ? (
                  <p className="type-code break-words">
                    {property.enum
                      .map((value) => JSON.stringify(value))
                      .join(" · ")}
                  </p>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      <SchemaLinks value={schema} />
      <details>
        <summary className="cursor-pointer rounded-sm type-body text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Schema JSON
        </summary>
        <pre className="mt-3 max-w-full overflow-x-auto rounded-md bg-muted p-4 type-code">
          {JSON.stringify(schema, null, 2)}
        </pre>
      </details>
    </div>
  )
}

function ContentSchemas({ content }: { content?: ApiContent }) {
  if (!content || !Object.keys(content).length)
    return (
      <p className="type-body text-muted-foreground">
        No response body is specified.
      </p>
    )
  return (
    <div className="space-y-4">
      {Object.entries(content).map(([mediaType, value]) => (
        <div key={mediaType} className="min-w-0 space-y-3">
          <p className="type-label text-muted-foreground">{mediaType}</p>
          {value.schema ? <SchemaDetails schema={value.schema} /> : null}
        </div>
      ))}
    </div>
  )
}

/** Build-time source only. Production never depends on a live Swagger route. */
export function ApiReference() {
  return (
    <div data-slot="api-reference" className="min-w-0 space-y-8">
      <p className="type-label text-muted-foreground">
        {formatCount(operations.length)} operations ·{" "}
        {formatCount(Object.keys(schemas).length)} schemas
      </p>
      <nav
        aria-label="API groups"
        className="flex flex-wrap gap-x-4 gap-y-2 type-body"
      >
        {tags.map((tag) => (
          <a key={tag} href={`#api-${tag}`} className={DOCS_LINK_CLASS}>
            {tag}
          </a>
        ))}
        <a href="#api-schemas" className={DOCS_LINK_CLASS}>
          Schemas
        </a>
      </nav>
      <section className="space-y-3 rounded-md border border-border bg-muted/30 p-4 sm:p-5">
        <h2 className="type-h4">Make a request</h2>
        <p className="type-body text-muted-foreground">
          Use the base path{" "}
          <code className="type-code">
            {openApiDocument.servers.map((server) => server.url).join(" or ")}
          </code>{" "}
          with the endpoints below.
        </p>
        <p className="type-body text-muted-foreground">
          Expand an endpoint to see its inputs and responses.
        </p>
        <p className="type-body text-muted-foreground">
          Scripts and tools use a scoped service token. Managing people, billing
          and tokens needs a signed-in person.
        </p>
        <Link className={DOCS_LINK_CLASS} href={docsPath("using-the-api")}>
          Use the API with a service token
        </Link>
        <details>
          <summary className="cursor-pointer rounded-sm type-body text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Authentication
          </summary>
          <div className="mt-3 space-y-3">
            {Object.entries(openApiDocument.components.securitySchemes).map(
              ([name, scheme]) => (
                <div key={name} className="space-y-1">
                  <p className="type-code">
                    {name}:{" "}
                    {"name" in scheme
                      ? `${scheme.name} (${scheme.in})`
                      : "Authorization: Bearer <token>"}
                  </p>
                  <p className="type-body text-muted-foreground">
                    {scheme.description}
                  </p>
                </div>
              )
            )}
          </div>
        </details>
      </section>
      {tags.map((tag) => (
        <section key={tag} id={`api-${tag}`} className="scroll-mt-24 space-y-3">
          <h2 className="type-h3 capitalize">{tag}</h2>
          {operations
            .filter(({ operation }) =>
              (operation.tags ?? ["General"]).includes(tag)
            )
            .map(({ path, method, operation }) => (
              <details
                key={`${method}:${path}`}
                data-api-operation={`${method.toUpperCase()} ${path}`}
                className="min-w-0 rounded-md border border-border bg-card"
              >
                <summary className={summaryClass}>
                  <span className="mr-3 type-label text-primary">
                    {method.toUpperCase()}
                  </span>
                  <code className="type-code break-all">{path}</code>
                  {operation.summary ? (
                    <span className="mt-2 block type-body text-muted-foreground">
                      {operation.summary}
                    </span>
                  ) : null}
                </summary>
                <div className="min-w-0 space-y-6 border-t border-border p-4">
                  {operation.description ? (
                    <details>
                      <summary className="cursor-pointer rounded-sm type-body text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        Usage notes
                      </summary>
                      <p className="mt-3 type-body whitespace-pre-line text-muted-foreground">
                        {operation.description}
                      </p>
                    </details>
                  ) : null}
                  <p className="type-body text-muted-foreground">
                    {operation.security?.length
                      ? `Authentication: ${operation.security.map((requirement) => Object.keys(requirement).join(" + ")).join(" or ")}`
                      : "No session required."}
                  </p>
                  {operation.parameters?.length ? (
                    <section className="space-y-3">
                      <h3 className="type-h4">Parameters</h3>
                      <dl className="divide-y divide-border">
                        {operation.parameters.map((parameter) => (
                          <div
                            key={`${parameter.in}:${parameter.name}`}
                            className="space-y-2 py-3 first:pt-0 last:pb-0"
                          >
                            <dt className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                              <code className="type-code break-all">
                                {parameter.name}
                              </code>
                              <span className="type-label text-muted-foreground">
                                {parameter.in} ·{" "}
                                {parameter.required ? "Required" : "Optional"}
                              </span>
                            </dt>
                            <dd className="space-y-2">
                              <p className="type-code">
                                <SchemaType schema={parameter.schema} />
                              </p>
                              {parameter.description ? (
                                <p className="type-body text-muted-foreground">
                                  {parameter.description}
                                </p>
                              ) : null}
                              {parameter.schema ? (
                                <details>
                                  <summary className="cursor-pointer rounded-sm type-body text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                    Constraints
                                  </summary>
                                  <pre className="mt-3 max-w-full overflow-x-auto rounded-md bg-muted p-4 type-code">
                                    {JSON.stringify(parameter.schema, null, 2)}
                                  </pre>
                                </details>
                              ) : null}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </section>
                  ) : null}
                  {operation.requestBody ? (
                    <section className="space-y-3">
                      <h3 className="type-h4">Request body</h3>
                      <p className="type-label text-muted-foreground">
                        {operation.requestBody.required
                          ? "Required"
                          : "Optional"}
                      </p>
                      <ContentSchemas content={operation.requestBody.content} />
                    </section>
                  ) : null}
                  <section className="space-y-3">
                    <h3 className="type-h4">Responses</h3>
                    {Object.entries(operation.responses).map(
                      ([status, response]) => (
                        <details
                          key={status}
                          className="min-w-0 rounded-md border border-border"
                        >
                          <summary className={summaryClass}>
                            <code className="mr-3 type-code text-primary">
                              {status}
                            </code>
                            <span className="type-body">
                              {response.description || "Success"}
                            </span>
                          </summary>
                          <div className="min-w-0 border-t border-border p-4">
                            <ContentSchemas content={response.content} />
                          </div>
                        </details>
                      )
                    )}
                  </section>
                </div>
              </details>
            ))}
        </section>
      ))}
      <section id="api-schemas" className="scroll-mt-24 space-y-3">
        <h2 className="type-h3">Schemas</h2>
        {Object.entries(schemas).map(([name, schema]) => (
          <details
            key={name}
            id={`schema-${name}`}
            className="min-w-0 scroll-mt-24 rounded-md border border-border bg-card target:border-primary"
          >
            <summary className={`${summaryClass} type-code break-all`}>
              {name}
            </summary>
            <div className="min-w-0 border-t border-border p-4">
              <SchemaDetails schema={schema} />
            </div>
          </details>
        ))}
      </section>
    </div>
  )
}
