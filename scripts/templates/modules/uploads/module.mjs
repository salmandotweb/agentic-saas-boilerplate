// The uploads module (ADR-013; `docs/modules/uploads.md` once installed):
// files a Workspace owns, sent straight to an S3-compatible bucket on a link
// the API signs. `pnpm add:module uploads` reads this manifest.
//
// `resource` registers the table as a tenant resource through the resource
// generator's own edits — id prefix, audit events, permissions, the item
// kind, the role walk, the row-level security suite, the registry — shaped
// by `shape`. `edits` is what only this module needs: the plan's storage
// limit, the five `STORAGE_*` variables in every place an environment
// variable lives, and the test tables that name its routes.
import { chain, intoBlock, intoTable, replaced } from "../../../codegen.mjs"

const API = "apps/api/src/modules/uploads"
const COLLECTION = "/workspaces/:workspaceId/uploads"
const ITEM = "/uploads/:uploadId"

/** The variables that configure the bucket: all five, or none. */
const ENV = [
  "STORAGE_ENDPOINT",
  "STORAGE_REGION",
  "STORAGE_BUCKET",
  "STORAGE_ACCESS_KEY_ID",
  "STORAGE_SECRET_ACCESS_KEY",
]

/** Megabytes a Workspace may store on each plan; null is unlimited. */
const STORAGE_MB = { free: "100", pro: "10_000", enterprise: "null" }

/** `storageMb` in the row of each plan inside the block `table` opens. */
const intoPlans = (table, row, indent) =>
  chain(
    ...Object.entries(STORAGE_MB).map(
      ([plan, value]) =>
        (text) =>
          intoBlock(
            text,
            new RegExp(`${table}[\\s\\S]*?\\b${plan}: \\{${row}`),
            `${indent}storageMb: ${value},`
          )
    )
  )

const NOT_SET_UP = '{ status: 409, code: "provider_unavailable" }'

export default {
  name: "uploads",
  summary:
    "Files a Workspace owns: direct-to-storage uploads (S3-compatible), signed downloads, a plan limit on stored megabytes.",
  resource: { name: "upload", prefix: "upl" },
  migration: "add_uploads",
  env: ENV,

  shape: {
    columns: [
      'name: "isolated.pdf"',
      'contentType: "application/pdf"',
      "sizeBytes: 1024",
    ],
    note: "A file the Workspace stores, by its name, type and size; the bytes are in the storage bucket (`pnpm add:module uploads`).",
    routes: [
      `| \`GET\` | \`${COLLECTION}\` | session | viewer |`,
      `| \`POST\` | \`${COLLECTION}\` | session | member |`,
      `| \`GET\` | \`${ITEM}\` | session | viewer |`,
      `| \`POST\` | \`${ITEM}/confirm\` | session | member |`,
      `| \`GET\` | \`${ITEM}/download\` | session | viewer |`,
      `| \`DELETE\` | \`${ITEM}\` | session | member |`,
    ],
    // Storage is not set up in the suites, so the walk's upload is a row
    // waiting for its file, written as the fixture owner.
    staffed: [
      "  /** An upload waiting for its file: no storage is set up here. */",
      "  upload(): Promise<string> {",
      '    return this.once("upload", async () => {',
      "      const [row] = await db",
      "        .insert(uploads)",
      "        .values({",
      "          workspaceId: uuidOf(this.ws),",
      '          name: "walked.pdf",',
      '          contentType: "application/pdf",',
      "          sizeBytes: 1024,",
      "        })",
      "        .returning({ id: uploads.id })",
      '      return uuidToId(row!.id, "upl")',
      "    })",
      "  }",
    ],
    bodies: [
      `  "post ${COLLECTION}": () => ({`,
      '    name: "walked.pdf",',
      '    content_type: "application/pdf",',
      "    size_bytes: 1024,",
      "  }),",
    ],
    copy: {
      created: {
        label: "File uploaded",
        summary: "Uploaded a file",
        meaning: "A file was uploaded and confirmed in storage.",
      },
      deleted: {
        label: "File deleted",
        summary: "Deleted a file",
        meaning: "An uploaded file was deleted.",
      },
    },
  },

  files: {
    "apps/api/src/database/schema/uploads.ts": "schema.ts.tpl",
    [`${API}/uploads.module.ts`]: "module.ts.tpl",
    [`${API}/uploads.controller.ts`]: "controller.ts.tpl",
    [`${API}/uploads.service.ts`]: "service.ts.tpl",
    [`${API}/uploads.repository.ts`]: "repository.ts.tpl",
    [`${API}/uploads.config.ts`]: "config.ts.tpl",
    [`${API}/storage.client.ts`]: "storage.client.ts.tpl",
    [`${API}/storage.client.spec.ts`]: "storage.client.spec.ts.tpl",
    [`${API}/storage-env.spec.ts`]: "storage-env.spec.ts.tpl",
    [`${API}/dto/upload.dto.ts`]: "dto.ts.tpl",
    [`${API}/core/presign.ts`]: "presign.ts.tpl",
    [`${API}/core/presign.spec.ts`]: "presign.spec.ts.tpl",
    [`${API}/core/storage-quota.ts`]: "storage-quota.ts.tpl",
    [`${API}/core/storage-quota.spec.ts`]: "storage-quota.spec.ts.tpl",
    [`${API}/core/object-key.ts`]: "object-key.ts.tpl",
    [`${API}/core/object-key.spec.ts`]: "object-key.spec.ts.tpl",
    "apps/api/test/uploads.e2e-spec.ts": "e2e-spec.ts.tpl",
    "packages/shared/src/schemas/upload.ts": "shared-schema.ts.tpl",
    "packages/shared/src/schemas/upload.test.ts": "shared-schema.test.ts.tpl",
    "apps/web/features/uploads/uploads.ts": "web-uploads.ts.tpl",
    "apps/web/features/uploads/uploads.test.ts": "web-uploads.test.ts.tpl",
    "docs/modules/uploads.md": "docs.md.tpl",
  },

  edits: {
    // —— the plan's storage limit, everywhere a plan limit is listed ————————
    "packages/shared/src/constants/plans.ts": chain(
      (text) =>
        intoBlock(
          text,
          "export interface PlanLimits {",
          [
            "  /**",
            "   * Megabytes of files stored: every confirmed upload, and each one",
            "   * still on its way (`docs/modules/uploads.md`).",
            "   */",
            "  storageMb: number | null",
          ].join("\n"),
          { list: false }
        ),
      intoPlans(
        "export const PLAN_LIMITS: Record<Plan, PlanLimits> = \\{",
        "",
        "    "
      )
    ),
    "packages/shared/src/constants/plans.test.ts": chain(
      intoPlans("const MATRIX = \\{", "\\s*limits: \\{", "      "),
      (text) => intoBlock(text, "const LIMIT_KEYS = [", '  "storageMb",')
    ),
    "packages/shared/src/types/problem.ts": (text) =>
      intoBlock(text, "export const COUNTED_LIMITS = [", '  "storageMb",'),
    "packages/shared/src/types/problem.test.ts": (text) =>
      intoBlock(
        text,
        "expect([...COUNTED_LIMITS]).toEqual([",
        '      "storageMb",'
      ),
    "packages/shared/src/schemas/user.ts": (text) =>
      intoBlock(
        text,
        "const planLimitsSchema = z.strictObject({",
        "  storageMb: limitSchema,"
      ),
    "apps/api/src/modules/workspaces/core/plan-limits.ts": chain(
      (text) =>
        intoBlock(
          text,
          "const NOUNS: Record<HeldLimit, string> = {",
          '  storageMb: "MB of file storage",'
        ),
      (text) =>
        intoBlock(
          text,
          /const COUNTS: Record<HeldLimit, \(current: number\) => string> = \{/,
          "  storageMb: (current) => `stores ${current} MB`,"
        )
    ),
    "apps/web/components/plan-limit-notice.tsx": chain(
      (text) =>
        intoBlock(
          text,
          /const NOUNS: Readonly<Record<CountedLimit, string>> = \{/,
          '  storageMb: "MB of file storage",'
        ),
      (text) =>
        intoBlock(
          text,
          /const TITLES: Readonly<Record<CountedLimit, string>> = \{/,
          '  storageMb: "Storage limit reached",'
        )
    ),
    "apps/web/features/auth/fixtures.ts": chain(
      (text) =>
        intoBlock(text, /const freeLimits: [^=]*= \{/, "  storageMb: 100,"),
      (text) =>
        intoBlock(text, /const proLimits: [^=]*= \{/, "  storageMb: 10_000,")
    ),
    "apps/web/features/marketing/content.ts": (text) =>
      intoBlock(
        text,
        /export const planLimitCopy: Record<keyof PlanLimits, LimitCopy> = \{/,
        [
          "  storageMb: {",
          '    one: "MB of file storage",',
          '    other: "MB of file storage",',
          '    unlimited: "Unlimited file storage",',
          "  },",
        ].join("\n")
      ),

    // —— the five variables, in every place one lives (add-env-var) ————————
    "apps/api/src/config/env.ts": chain(
      (text) =>
        intoBlock(
          text,
          /export const envSchema = z\s*\.object\(\{/,
          [
            "    /**",
            "     * File storage for uploads (`docs/modules/uploads.md`): an",
            "     * S3-compatible bucket at an https endpoint, addressed path-style.",
            "     * All five or none — with none, the routes that need storage",
            "     * answer `409 provider_unavailable`.",
            "     */",
            "    STORAGE_ENDPOINT: z.url({ protocol: /^https$/ }).optional(),",
            "    STORAGE_REGION: z",
            "      .string()",
            "      .regex(/^[a-z0-9-]{1,64}$/)",
            "      .optional(),",
            "    STORAGE_BUCKET: z",
            "      .string()",
            "      .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/)",
            "      .optional(),",
            "    STORAGE_ACCESS_KEY_ID: z.string().min(1).optional(),",
            "    STORAGE_SECRET_ACCESS_KEY: z.string().min(1).optional(),",
          ].join("\n")
        ),
      (text) =>
        replaced(
          text,
          /\n\nexport type Env = z\.infer<typeof envSchema>/,
          (declaration) =>
            [
              "",
              "  .refine(",
              "    (env) => {",
              "      const set = [",
              ...ENV.map((name) => `        env.${name},`),
              "      ].filter(Boolean).length",
              `      return set === 0 || set === ${ENV.length}`,
              "    },",
              "    {",
              "      message:",
              '        "Set all five STORAGE_* variables together, or none to leave file storage unconfigured",',
              '      path: ["STORAGE_ENDPOINT"],',
              "    }",
              `  )${declaration}`,
            ].join("\n")
        )
    ),
    "apps/api/.env.example": (text) =>
      `${text.trimEnd()}\n\n${[
        "# File storage for uploads (docs/modules/uploads.md): an S3-compatible",
        "# bucket (AWS S3, Cloudflare R2, Backblaze B2) at an https endpoint,",
        "# addressed path-style. Set all five or none: with none, uploading and",
        "# downloading answer that file storage is not set up.",
        "# STORAGE_ENDPOINT=https://s3.eu-west-1.amazonaws.com",
        "# STORAGE_REGION=eu-west-1",
        "# STORAGE_BUCKET=",
        "# STORAGE_ACCESS_KEY_ID=",
        "# STORAGE_SECRET_ACCESS_KEY=",
      ].join("\n")}\n`,
    "turbo.json": (text) =>
      intoBlock(
        text,
        /"globalEnv": \[/,
        ENV.map((name) => `    "${name}"`).join(",\n")
      ),
    // The operator's to set, so the Railway file names the family as one it
    // leaves alone: an apply would otherwise plan to delete all five.
    ".railway/railway.ts": (text) =>
      intoBlock(
        text,
        /\bignore: \[/,
        [
          "        // File storage for uploads: all five together, on `api`.",
          '        "STORAGE_*",',
        ].join("\n")
      ),
    "deploy/railway/README.md": (text) =>
      intoTable(
        text,
        "## Variables",
        "| `api` | `STORAGE_*` | Optional: file storage for uploads, all five set together (see `apps/api/.env.example`) |"
      ),
    "docs/architecture/00-registry.md": chain(
      (text) =>
        intoTable(text, "## Environment variables", [
          "| `STORAGE_ENDPOINT` | api | Optional, with the four below: file storage for uploads. The bucket's S3 API origin, `https`. |",
          "| `STORAGE_REGION` | api | The bucket's region (`auto` on R2). |",
          "| `STORAGE_BUCKET` | api | The bucket's name. |",
          "| `STORAGE_ACCESS_KEY_ID` | api | A key that may get, put and delete objects in the bucket. |",
          "| `STORAGE_SECRET_ACCESS_KEY` | api | Its secret. |",
        ]),
      (text) =>
        replaced(
          text,
          /(\nPlan limits \(`PLAN_LIMITS`[^\n]*(?:\n[^\n]+)*)/,
          (paragraph) =>
            `${paragraph}\n\`storageMb\` is megabytes of files stored, uploads still on their way\nincluded (\`docs/modules/uploads.md\`).`
        )
    ),

    // —— the suites that list routes and providers ——————————————————————————
    "apps/api/test/setup/worker-database.ts": (text) =>
      intoBlock(
        text,
        /for \(const name of \[/,
        [
          "  // Nor a storage bucket: `uploads.e2e-spec.ts` configures its own",
          "  // client, against a stub of the bucket.",
          ...ENV.map((name) => `  "${name}",`),
        ].join("\n")
      ),
    "apps/api/test/role-floors.e2e-spec.ts": chain(
      (text) =>
        replaced(
          text,
          /import \{([^}]*)\} from "\.\.\/src\/database\/schema\/index\.js"/,
          (_, imported) =>
            `import {${imported.trimEnd().replace(/,$/, "")}, uploads } from "../src/database/schema/index.js"`
        ),
      (text) =>
        intoBlock(
          text,
          /const OUTCOMES: Record<[\s\S]*?> = \{/,
          [
            "  // File storage is not set up in these suites (`worker-database.ts`),",
            "  // so whoever the floor admits is answered that the provider is",
            "  // missing; `uploads.e2e-spec.ts` walks the routes with it set up.",
            `  "post ${COLLECTION}": {`,
            `    member: ${NOT_SET_UP},`,
            `    admin: ${NOT_SET_UP},`,
            `    owner: ${NOT_SET_UP},`,
            "  },",
            `  "post ${ITEM}/confirm": {`,
            `    member: ${NOT_SET_UP},`,
            `    admin: ${NOT_SET_UP},`,
            `    owner: ${NOT_SET_UP},`,
            "  },",
            `  "get ${ITEM}/download": {`,
            `    viewer: ${NOT_SET_UP},`,
            `    member: ${NOT_SET_UP},`,
            `    admin: ${NOT_SET_UP},`,
            `    owner: ${NOT_SET_UP},`,
            "  },",
          ].join("\n")
        )
    ),
    // A presigned link is a credential: `scrubUrl` censors its signature,
    // the key id and a session token, so one that reaches a log line is inert.
    "packages/shared/src/logging/scrub-url.ts": (text) =>
      intoBlock(
        text,
        "export const SENSITIVE_QUERY_NAMES = [",
        [
          '  "x-amz-credential",',
          '  "x-amz-security-token",',
          '  "x-amz-signature",',
        ].join("\n")
      ),
    "apps/api/src/common/idempotency/idempotent-routes.spec.ts": (text) =>
      intoBlock(
        text,
        "const UNKEYED: Readonly<Record<string, string>> = {",
        [
          `  "post ${COLLECTION}":`,
          '    "its answer carries a signed upload link, made for that answer and never stored, so there is none to replay; a retry starts another upload, which holds storage only until it lapses",',
        ].join("\n")
      ),
  },

  next: [
    "pnpm db:migrate                       apply the migration (review its SQL first)",
    "pnpm env:init                         adds nothing for uploads: its keys are optional",
    "apps/api/.env                         set the five STORAGE_* keys to turn uploads on (ask the user: agents do not edit env files)",
    "pnpm --filter api test:e2e            the new suite, and the isolation and role walks",
    "docs/modules/uploads.md               routes, limits, bucket set-up and what is not done yet",
  ],
}
