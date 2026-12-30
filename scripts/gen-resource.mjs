#!/usr/bin/env node
/**
 * Adds a tenant resource end to end:
 *
 *   pnpm gen:resource --name "meeting note"
 *
 * It writes the table, the API module (controller, service, repository,
 * DTO), the shared Zod schemas and an end-to-end suite from
 * `scripts/templates/resource/`, and registers the new names everywhere the
 * code base keeps a list: id prefixes, audit events, permissions, the item
 * kinds a flat route is scoped by, the API module list, the role walk, the
 * web's event labels and the naming registry. Then it generates the
 * migration, with row-level security and the `item_scope` branch appended,
 * and refreshes the OpenAPI contract.
 *
 * It writes the resource's screens too, from `templates/resource/web/`,
 * modelled on Projects: a list at `/<plural>` with its empty, loading and
 * error states, one item's page at `/<plural>/:<singular>Id`, and create,
 * rename and delete at the floors the API holds. They are registered where
 * the web keeps a list — the route table, the sidebar, the command palette,
 * the role floors, the `/design-system` gallery — and in the tests that
 * hold those lists. `--no-web` leaves all of that out, for a resource only
 * the API serves.
 *
 * The resource it makes is deliberately small — a name, its creator and two
 * timestamps; a `viewer` reads and a `member` writes — and it is correct by
 * the two guarantees from the first commit: tenant isolation and the audit
 * log. Grow it from there.
 *
 * Nothing is written unless every edit applies: a registry file that no
 * longer has the shape this script expects is named, and the run stops.
 *
 * Flags: --name, --plural, --prefix, --no-web, --dry-run, --skip-migration,
 * --skip-openapi, --migration-only (the files are there; finish the run),
 * --help.
 */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import {
  addMigration,
  beforeEntry,
  beforeRow,
  capital,
  chain,
  closerOf,
  intoBlock,
  intoTable,
  merged,
  MIGRATIONS,
  migrationsOf,
  planOf,
  render,
  replaced,
  run as runIn,
  securitySql,
  withImport,
  withModuleImport,
  withNamedImport,
  writePlan,
} from "./codegen.mjs"

// The helpers both generators use live in `codegen.mjs`; these are the ones
// this script's own tests and `add-module.mjs` read from here.
export { closerOf, intoBlock, intoTable, render, securitySql }

const SELF = fileURLToPath(import.meta.url)
const ROOT = resolve(dirname(SELF), "..")
const TEMPLATES = join(dirname(SELF), "templates", "resource")

/** The entities the template ships: a new resource may not reuse a name. */
const TAKEN = new Set([
  "user",
  "session",
  "identity",
  "workspace",
  "member",
  "invitation",
  "project",
  "audit event",
  "service token",
  "ai generation",
  "billing event",
  "plan",
  "role",
  "account",
  "setting",
])

export function argsOf(argv) {
  const args = {
    dryRun: false,
    migrationOnly: false,
    noWeb: false,
    skipMigration: false,
    skipOpenapi: false,
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const [flag, inline] = arg.split(/=(.*)/s)
    const value = () => (inline !== undefined ? inline : argv[++i])
    if (flag === "--name") args.name = value()
    else if (flag === "--plural") args.plural = value()
    else if (flag === "--prefix") args.prefix = value()
    else if (flag === "--dry-run") args.dryRun = true
    else if (flag === "--migration-only") args.migrationOnly = true
    else if (flag === "--no-web") args.noWeb = true
    else if (flag === "--skip-migration") args.skipMigration = true
    else if (flag === "--skip-openapi") args.skipOpenapi = true
    else if (flag === "--help" || flag === "-h") args.help = true
    else args.unknown = arg
  }
  return args
}

/** English plural of the last word: enough for a default, `--plural` otherwise. */
export function pluralOf(word) {
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`
  if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`
  return `${word}s`
}

const wordsOf = (text) =>
  text
    .trim()
    .toLowerCase()
    .split(/[\s_-]+/)
    .filter(Boolean)

/**
 * Every spelling a template uses, from the singular in words: `meeting note`
 * gives `meetingNote`, `MeetingNote`, `meeting-note`, `meeting_note`,
 * "meeting note" and "Meeting note", each with its plural, the id prefix and
 * the article.
 */
export function namesOf({ name, plural, prefix }) {
  const one = wordsOf(name)
  const many = plural
    ? wordsOf(plural)
    : [...one.slice(0, -1), pluralOf(one.at(-1))]
  const forms = (words) => ({
    camel: words[0] + words.slice(1).map(capital).join(""),
    pascal: words.map(capital).join(""),
    kebab: words.join("-"),
    snake: words.join("_"),
    human: words.join(" "),
  })
  const single = forms(one)
  const multiple = forms(many)
  return {
    camel: single.camel,
    camels: multiple.camel,
    Pascal: single.pascal,
    Pascals: multiple.pascal,
    kebab: single.kebab,
    kebabs: multiple.kebab,
    snake: single.snake,
    snakes: multiple.snake,
    human: single.human,
    humans: multiple.human,
    Human: capital(single.human),
    Humans: capital(multiple.human),
    prefix: prefix ?? one.join("").slice(0, 4),
    a: /^[aeiou]/.test(single.human) ? "an" : "a",
  }
}

/** Why these arguments cannot be used, or null. `state` is what the repo holds. */
export function problemOf(args, state) {
  if (args.unknown) return `unknown option ${args.unknown}`
  if (!args.name) return 'Pass --name "<singular>", for example --name "note".'
  if (!/^[a-z][a-z ]{1,38}[a-z]$/i.test(args.name.trim())) {
    return "--name is the singular in plain words: letters and spaces, 3 to 40 characters."
  }
  if (args.plural && !/^[a-z][a-z ]{1,40}[a-z]$/i.test(args.plural.trim())) {
    return "--plural is plain words: letters and spaces."
  }
  const names = namesOf(args)
  if (TAKEN.has(names.human)) return `"${names.human}" is already an entity.`
  if (names.camel === names.camels) {
    return `"${names.human}" and its plural are spelled the same; pass --plural.`
  }
  if (!/^[a-z]{2,8}$/.test(names.prefix)) {
    return "--prefix is 2 to 8 lowercase letters."
  }
  if (args.migrationOnly) {
    return state.tables.includes(names.kebabs)
      ? null
      : `apps/api/src/database/schema/${names.kebabs}.ts is not there yet; run without --migration-only.`
  }
  if (state.idKeys.includes(names.camel)) {
    return `ID_PREFIXES already has "${names.camel}".`
  }
  if (state.idPrefixes.includes(names.prefix)) {
    return `The id prefix "${names.prefix}_" is taken; pass --prefix.`
  }
  if (state.tables.includes(names.kebabs)) {
    return `apps/api/src/database/schema/${names.kebabs}.ts already exists.`
  }
  // An item route finds its Workspace by its parameter's name and its kind,
  // so neither may be one another resource already answers to.
  if ((state.scopingParams ?? []).includes(`${names.camel}Id`)) {
    return `A route already takes ":${names.camel}Id"; pick another name.`
  }
  if ((state.itemKinds ?? []).includes(names.snake)) {
    return `item_scope already has the kind "${names.snake}"; pick another name.`
  }
  if (args.noWeb) return null
  // Its screens take a path, a feature folder and a gallery section of
  // their own; none may be one the web already has.
  if ((state.reservedSlugs ?? []).includes(names.kebabs)) {
    return `The web already answers /${names.kebabs}; pass --plural for another path, or --no-web.`
  }
  if ((state.webFeatures ?? []).includes(names.kebabs)) {
    return `apps/web/features/${names.kebabs} already exists; pass --plural, or --no-web.`
  }
  if ((state.gallerySections ?? []).includes(names.kebabs)) {
    return `The gallery already has a section "${names.kebabs}"; pass --plural, or --no-web.`
  }
  // Its route key and its path builder are new names in lib/routes.ts.
  const taken = [
    [state.routeKeys, names.camels],
    [state.routeExports, `${names.camel}Path`],
  ].find(([held, name]) => (held ?? []).includes(name))
  if (taken) {
    return `apps/web/lib/routes.ts already has "${taken[1]}"; pick another name, or --no-web.`
  }
  return null
}

/** The files a resource adds: path from the repo root → template file. */
export function newFiles(names) {
  const api = `apps/api/src/modules/${names.kebabs}`
  return {
    [`apps/api/src/database/schema/${names.kebabs}.ts`]: "schema.ts.tpl",
    [`${api}/${names.kebabs}.module.ts`]: "module.ts.tpl",
    [`${api}/${names.kebabs}.controller.ts`]: "controller.ts.tpl",
    [`${api}/${names.kebabs}.service.ts`]: "service.ts.tpl",
    [`${api}/${names.kebabs}.repository.ts`]: "repository.ts.tpl",
    [`${api}/dto/${names.kebab}.dto.ts`]: "dto.ts.tpl",
    [`packages/shared/src/schemas/${names.kebab}.ts`]: "shared-schema.ts.tpl",
    [`packages/shared/src/schemas/${names.kebab}.test.ts`]:
      "shared-schema.test.ts.tpl",
    [`apps/api/test/${names.kebabs}.e2e-spec.ts`]: "e2e-spec.ts.tpl",
  }
}

/**
 * The files a resource's screens add: path from the repo root → template
 * file. The list and the item page with their boundaries, the feature's
 * reads, writes and views, their tests, and the gallery section that shows
 * every state of them.
 */
export function webFiles(names) {
  const n = names
  const route = `apps/web/app/(app)/${n.kebabs}`
  const item = `${route}/[${n.camel}Id]`
  const feature = `apps/web/features/${n.kebabs}`
  const parts = `${feature}/components`
  return {
    [`${route}/page.tsx`]: "web/page.tsx.tpl",
    [`${route}/page.test.tsx`]: "web/page.test.tsx.tpl",
    [`${route}/loading.tsx`]: "web/loading.tsx.tpl",
    [`${route}/error.tsx`]: "web/error.tsx.tpl",
    [`${item}/page.tsx`]: "web/item-page.tsx.tpl",
    [`${item}/loading.tsx`]: "web/item-loading.tsx.tpl",
    [`${item}/error.tsx`]: "web/item-error.tsx.tpl",
    [`${feature}/read-${n.kebab}.ts`]: "web/read.ts.tpl",
    [`${feature}/${n.kebab}-form.ts`]: "web/form.ts.tpl",
    [`${feature}/fixtures.ts`]: "web/fixtures.ts.tpl",
    [`${feature}/hooks/use-${n.kebabs}.ts`]: "web/hooks.ts.tpl",
    [`${parts}/${n.kebab}-list.tsx`]: "web/list.tsx.tpl",
    [`${parts}/${n.kebab}-list.test.tsx`]: "web/list.test.tsx.tpl",
    [`${parts}/new-${n.kebab}.tsx`]: "web/new.tsx.tpl",
    [`${parts}/new-${n.kebab}-dialog.tsx`]: "web/new-dialog.tsx.tpl",
    [`${parts}/new-${n.kebab}-dialog.test.tsx`]: "web/new-dialog.test.tsx.tpl",
    [`${parts}/${n.kebab}-details.tsx`]: "web/details.tsx.tpl",
    [`${parts}/${n.kebab}-settings.tsx`]: "web/settings.tsx.tpl",
    [`${parts}/${n.kebab}-settings-form.tsx`]: "web/settings-form.tsx.tpl",
    [`${parts}/${n.kebab}-danger-zone.tsx`]: "web/danger-zone.tsx.tpl",
    [`apps/web/app/design-system/sections/${n.kebabs}.tsx`]:
      "web/gallery-section.tsx.tpl",
  }
}

/** The icon a generated section takes in the sidebar until it is given its own. */
const WEB_ICON = "BoxIcon"

/**
 * Every existing file a resource's screens are registered in, and the edit
 * that registers them — kept apart from `edits`, which a module's table
 * shares (`add-module.mjs`) and `--no-web` runs alone.
 *
 * The web keeps its lists in an order: the working set, then `/settings`
 * and the pages pinned below it. A resource's rows go in ahead of
 * `/settings` in each, so the sidebar, the palette and the route table agree,
 * and a second resource follows the first.
 */
export function webEdits(names) {
  const n = names
  const list = `/${n.kebabs}`
  const item = `${list}/:${n.camel}Id`
  const feature = `@/features/${n.kebabs}`
  return {
    "apps/web/lib/routes.ts": chain(
      (text) =>
        beforeEntry(
          text,
          "export const APP_ROUTES = {",
          /\bsettings:/,
          `${n.camels}: "${list}",`
        ),
      (text) =>
        beforeEntry(
          text,
          /export const ROUTE_TABLE: [^=]*= \[/,
          /"\/settings"/,
          [`"${list}",`, `"${item}",`]
        ),
      (text) =>
        [
          text.trimEnd(),
          "",
          `/** ${capital(n.a)} ${n.human}'s page, by its \`${n.prefix}_\` id alone (ADR-006). */`,
          `export function ${n.camel}Path(${n.camel}Id: string): string {`,
          `  return \`\${APP_ROUTES.${n.camels}}/\${encodeURIComponent(${n.camel}Id)}\``,
          "}",
          "",
        ].join("\n")
    ),
    "packages/shared/src/constants/slugs.ts": (text) =>
      beforeEntry(
        text,
        "export const RESERVED_SLUGS = [",
        /"settings"/,
        `"${n.kebabs}",`
      ),
    "apps/web/lib/roles.ts": (text) =>
      intoBlock(
        text,
        "export const ROLE_FLOOR = {",
        [
          `  /** Create, rename or delete ${n.a} ${n.human} (\`${n.snake}:write\`). */`,
          `  edit${n.Pascals}: "member",`,
        ].join("\n")
      ),
    "apps/web/lib/roles.test.ts": (text) =>
      intoBlock(text, /\[(?=\s*"editProjects")/, `      "edit${n.Pascals}",`),
    "apps/web/components/app-nav.ts": chain(
      (text) => withNamedImport(text, WEB_ICON, "lucide-react"),
      (text) =>
        intoBlock(
          text,
          /export const APP_NAV: [^=]*= \[/,
          `  { href: APP_ROUTES.${n.camels}, label: "${n.Humans}", icon: ${WEB_ICON} },`
        )
    ),
    "apps/web/components/app-nav.test.ts": (text) =>
      intoBlock(
        text,
        "expect(APP_NAV.map((item) => item.label)).toEqual([",
        `      "${n.Humans}",`
      ),
    "apps/web/components/app-sidebar.test.tsx": chain(
      (text) =>
        beforeEntry(
          text,
          "expect(links).toEqual([",
          /\[\s*"Settings",\s*"\/settings",?\s*\]/,
          `["${n.Humans}", "${list}"],`
        ),
      (text) =>
        beforeEntry(
          text,
          /for \(const label of \[/,
          /"Settings"/,
          `"${n.Humans}",`
        )
    ),
    "apps/web/components/palette-commands.ts": chain(
      (text) => withNamedImport(text, `${n.camel}Path`, "@/lib/routes"),
      (text) =>
        intoBlock(
          text,
          /export const PAGE_LABELS: Readonly<[\s\S]*?> = \{/,
          `  [APP_ROUTES.${n.camels}]: { label: "${n.Humans}" },`
        ),
      (text) =>
        intoBlock(
          text,
          "const ID_ROUTES = [",
          `  { prefix: ID_PREFIXES.${n.camel}, noun: "${n.human}", path: ${n.camel}Path },`
        )
    ),
    "apps/web/components/palette-commands.test.ts": (text) =>
      beforeEntry(
        text,
        "expect(expected).toEqual([",
        /SETTINGS_ROUTES\.general/,
        `APP_ROUTES.${n.camels},`
      ),
    "apps/web/app/screens.test.ts": (text) =>
      beforeEntry(
        text,
        "expect(screens.map(([path]) => path)).toEqual([",
        /"\/settings"/,
        [`"${list}",`, `"${item}",`]
      ),
    "apps/web/app/route-boundaries.test.tsx": (text) =>
      beforeEntry(
        text,
        /expect\.arrayContaining\(\[(?=\s*"\(app\)\/dashboard")/,
        /"\(app\)\/settings"/,
        [`"(app)/${n.kebabs}",`, `"(app)/${n.kebabs}/[${n.camel}Id]",`]
      ),
    "apps/web/app/empty-states.test.tsx": chain(
      (text) =>
        withImport(
          text,
          `import { ${n.Pascal}List } from "${feature}/components/${n.kebab}-list"`
        ),
      (text) =>
        intoBlock(
          text,
          "const LISTS: readonly Case[] = [",
          [
            "  [",
            `    "${list}, none yet, for a member",`,
            "    () => (",
            `      <${n.Pascal}List`,
            `        ${n.camels}={[]}`,
            `        createAction={<button type="button">New ${n.human}</button>}`,
            "      />",
            "    ),",
            "  ],",
            "  [",
            `    "${list}, none yet, for a viewer",`,
            `    () => <${n.Pascal}List ${n.camels}={[]} />,`,
            "  ],",
          ].join("\n")
        )
    ),
    "apps/web/app/(app)/unknown-id.test.tsx": chain(
      (text) =>
        replaced(
          text,
          /const \{ default: AppNotFound \} =\s*await import\("\.\/not-found"\)/,
          (found) =>
            `const { default: ${n.Pascal}Page } = await import("./${n.kebabs}/[${n.camel}Id]/page")\n${found}`
        ),
      (text) =>
        intoBlock(
          text,
          "const PAGES = [",
          [
            "  [",
            `    "${item}",`,
            "    (id: string) =>",
            `      ${n.Pascal}Page({ params: Promise.resolve({ ${n.camel}Id: id }) }),`,
            "  ],",
          ].join("\n")
        )
    ),
    "apps/web/app/design-system/gallery.ts": (text) =>
      intoBlock(
        text,
        "export const GALLERY_SECTIONS = [",
        `  { id: "${n.kebabs}", label: "${n.Humans}", group: "Screens" },`
      ),
    "apps/web/app/design-system/showcase.tsx": chain(
      (text) =>
        withImport(
          text,
          `import { ${n.Pascals}Section } from "./sections/${n.kebabs}"`
        ),
      (text) =>
        replaced(
          text,
          /\n([ \t]*)<\/main>/,
          (_, indent) =>
            `\n${indent}  <${n.Pascals}Section />\n${indent}</main>`
        )
    ),
    "docs/architecture/00-registry.md": (text) =>
      beforeRow(text, "## Web routes", /^\|\s*`\/settings`\s*\|/, [
        `| \`${list}\` | app | ${n.Humans}: the list, and the dialog that creates one |`,
        `| \`${item}\` | app | ${capital(n.a)} ${n.human}: its record, its name and its danger zone |`,
      ]),
  }
}

/** A run's new files and edits: the resource's, and its screens' unless `web` is off. */
export function planned(names, { web = true } = {}) {
  return {
    files: { ...newFiles(names), ...(web ? webFiles(names) : {}) },
    edits: web ? merged(edits(names), webEdits(names)) : edits(names),
  }
}

/**
 * Every existing file a resource is registered in, and the edit that
 * registers it. Each edit returns the new text, or null when the file no
 * longer has the shape it reads — `scripts/gen-resource.test.mjs` runs them
 * all against the repository, so a refactor that moves an anchor fails CI
 * rather than the next person's first run.
 *
 * `shape` is what differs for a tenant resource that is not the generated
 * one — a module's table (`add-module.mjs`, ADR-013): the `columns` a row
 * needs beside its Workspace, as object-literal entries; its `note` in the
 * registry's Domain table; its `routes`, as rows of the API routes table;
 * the role walk's `staffed` method that makes one and the `bodies` its
 * routes take; and the `copy` its two audit events read as.
 */
export function edits(names, shape = {}) {
  const n = names
  const routes = `/workspaces/:workspaceId/${n.kebabs}`
  const item = `/${n.kebabs}/:${n.camel}Id`
  const columns = shape.columns ?? ['name: "Isolated"']
  const note =
    shape.note ??
    "Generated by `pnpm gen:resource`: a name, its creator and two timestamps."
  const routeRows = shape.routes ?? [
    `| \`GET\` | \`${routes}\` | session | viewer |`,
    `| \`POST\` | \`${routes}\` | session | member |`,
    `| \`GET\` | \`${item}\` | session | viewer |`,
    `| \`PATCH\` | \`${item}\` | session | member |`,
    `| \`DELETE\` | \`${item}\` | session | member |`,
  ]
  const staffed = shape.staffed ?? [
    `  ${n.camel}(): Promise<string> {`,
    `    return this.once("${n.kebab}", () =>`,
    `      this.created(\`/workspaces/\${this.ws}/${n.kebabs}\`, { name: "Walked" })`,
    "    )",
    "  }",
  ]
  const bodies = shape.bodies ?? [
    `  "post ${routes}": () => ({ name: "Walked ${n.human}" }),`,
    `  "patch ${item}": () => ({ name: "Walked again" }),`,
  ]
  const copy = shape.copy ?? {
    created: {
      label: `${n.Human} created`,
      summary: `Created ${n.a} ${n.human}`,
      meaning: `${capital(n.a)} ${n.human} was created.`,
    },
    deleted: {
      label: `${n.Human} deleted`,
      summary: `Deleted ${n.a} ${n.human}`,
      meaning: `${capital(n.a)} ${n.human} was deleted.`,
    },
  }
  return {
    "packages/shared/src/types/ids.ts": (text) =>
      intoBlock(
        text,
        "export const ID_PREFIXES = {",
        `  ${n.camel}: "${n.prefix}",`
      ),
    "packages/shared/src/constants/enums.ts": (text) =>
      intoBlock(
        text,
        "export const AUDIT_EVENT = [",
        `  "${n.snake}.created",\n  "${n.snake}.deleted",`
      ),
    "packages/shared/src/types/ids.test.ts": (text) =>
      intoBlock(
        text,
        "expect(ID_PREFIXES).toStrictEqual({",
        `      ${n.camel}: "${n.prefix}",`
      ),
    "packages/shared/src/constants/enums.test.ts": (text) =>
      intoBlock(
        text,
        "expect([...AUDIT_EVENT]).toEqual([",
        `      "${n.snake}.created",\n      "${n.snake}.deleted",`
      ),
    "packages/shared/src/schemas/index.ts": (text) =>
      `${text.trimEnd()}\nexport * from "./${n.kebab}.js"\n`,
    "apps/api/src/database/schema/index.ts": (text) =>
      `${text.trimEnd()}\nexport * from "./${n.kebabs}.js"\n`,
    "apps/api/src/modules/workspaces/workspaces.repository.ts": (text) => {
      // The formatter lays this union out three ways as it grows: on the
      // line, whole on the line under `=`, and one kind to a line. The kinds
      // are read as kinds, wherever their line breaks fall.
      const kinds = /export type ItemKind =\s*\|?\s*"\w+"(?:\s*\|\s*"\w+")*/
      return kinds.test(text)
        ? text.replace(kinds, (union) => `${union} | "${n.snake}"`)
        : null
    },
    "apps/api/src/common/auth/access.guard.ts": (text) =>
      intoBlock(
        text,
        /export const SCOPING_PARAMS: Record<[^=]*> = \{/,
        `  ${n.camel}Id: { prefix: ID_PREFIXES.${n.camel}, kind: "${n.snake}", noun: "${n.Human}" },`
      ),
    "apps/api/src/modules/workspaces/core/roles.ts": chain(
      (text) => {
        const union = /export type Permission =(?:\n[ \t]*\|[^\n]*)+/
        return union.test(text)
          ? text.replace(
              union,
              (all) => `${all}\n  | "${n.snake}:read"\n  | "${n.snake}:write"`
            )
          : null
      },
      (text) =>
        intoBlock(
          text,
          "const VIEWER: Permission[] = [",
          `  "${n.snake}:read",`
        ),
      (text) =>
        intoBlock(
          text,
          "const MEMBER: Permission[] = [",
          `  "${n.snake}:write",`
        )
    ),
    "apps/api/src/app.module.ts": chain(
      (text) =>
        withModuleImport(
          text,
          `import { ${n.Pascals}Module } from "./modules/${n.kebabs}/${n.kebabs}.module.js"`,
          `./modules/${n.kebabs}/${n.kebabs}.module.js`
        ),
      (text) =>
        intoBlock(text, /@Module\(\{\s*imports: \[/, `    ${n.Pascals}Module,`)
    ),
    "apps/api/src/modules/audit/dto/audit-event.dto.ts": (text) =>
      intoBlock(
        text,
        "const PAYLOAD_IDS: Record<string, IdPrefix> = {",
        `  ${n.snake}_id: ID_PREFIXES.${n.camel},`
      ),
    "apps/api/test/role-floors.e2e-spec.ts": chain(
      (text) =>
        intoBlock(text, "class Staffed {", ["", ...staffed].join("\n"), {
          list: false,
        }),
      (text) =>
        intoBlock(
          text,
          "const PARAMS: Record<string, ParamResolver> = {",
          `  ${n.camel}Id: (staffed) => staffed.${n.camel}(),`
        ),
      (text) =>
        intoBlock(
          text,
          /const BODIES: Record<[\s\S]*?> = \{/,
          bodies.join("\n")
        )
    ),
    "apps/api/test/row-level-security.int-spec.ts": chain(
      (text) =>
        intoBlock(
          text,
          /const TENANT_ROWS: Record<[\s\S]*?> = \{/,
          [
            `  ${n.snakes}: (db, home) =>`,
            `    db.insert(schema.${n.camels}).values({`,
            "      workspaceId: home.workspaceId,",
            ...columns.map((column) => `      ${column},`),
            "    }),",
          ].join("\n")
        ),
      // The new branch of `item_scope`, read as the runtime role reads it:
      // the suite spells the function's schema, so it is taken from there.
      (text) => {
        const scope = /select \* from (\w+)\.item_scope\(/.exec(text)?.[1]
        if (!scope) return null
        const test = [
          `it("scopes ${n.a} ${n.human} by its id alone through item_scope, with no Project", async () => {`,
          "  const home = await aWorkspace(owner)",
          "  const [row] = await owner",
          `    .insert(schema.${n.camels})`,
          `    .values({ workspaceId: home.workspaceId, ${columns.join(", ")} })`,
          `    .returning({ id: schema.${n.camels}.id })`,
          "",
          "  const scopeOf = async (kind: string, id: string) =>",
          "    (",
          "      await runtime.execute(",
          "        sql`select * from " +
            scope +
            ".item_scope(${kind}, ${id}::uuid)`",
          "      )",
          "    ).rows",
          "",
          `  expect(await scopeOf("${n.snake}", row!.id)).toEqual([`,
          "    { workspace_id: home.workspaceId, project_id: null },",
          "  ])",
          `  expect(await scopeOf("${n.snake}", randomUUID())).toEqual([])`,
          "  // No other kind resolves this row.",
          '  expect(await scopeOf("project", row!.id)).toEqual([])',
          "})",
        ].join("\n")
        return `${text.trimEnd()}\n\n${test}\n`
      }
    ),
    "apps/web/features/audit-log/describe-event.ts": chain(
      (text) =>
        intoBlock(
          text,
          /export const AUDIT_EVENT_LABEL: [^=]*= \{/,
          [
            `  "${n.snake}.created": "${copy.created.label}",`,
            `  "${n.snake}.deleted": "${copy.deleted.label}",`,
          ].join("\n")
        ),
      (text) =>
        intoBlock(
          text,
          "switch (event) {",
          [
            `    case "${n.snake}.created":`,
            `      return "${copy.created.summary}"`,
            `    case "${n.snake}.deleted":`,
            `      return "${copy.deleted.summary}"`,
          ].join("\n"),
          { list: false }
        )
    ),
    "apps/web/features/docs/reference-tables.tsx": (text) =>
      intoBlock(
        text,
        "const AUDIT_EVENT_MEANING: Record<AuditEvent, string> = {",
        [
          `  "${n.snake}.created": "${copy.created.meaning}",`,
          `  "${n.snake}.deleted": "${copy.deleted.meaning}",`,
        ].join("\n")
      ),
    "docs/architecture/00-registry.md": chain(
      (text) =>
        intoTable(
          text,
          "## Domain",
          `| ${n.Human} | \`${n.snakes}\` | \`${n.prefix}_\` | yes | ${note} |`
        ),
      (text) => {
        const row = /^\| `Permission` \|.*$/m
        const found = row.exec(text)
        if (!found) return null
        const next = found[0]
          .replace(" (`viewer`)", `, \`${n.snake}:read\` (\`viewer\`)`)
          .replace(" (`member`)", `, \`${n.snake}:write\` (\`member\`)`)
        return next === found[0] ? null : text.replace(row, () => next)
      },
      (text) => {
        const row = /^(\| `AUDIT_EVENT`\s*\|.*?)(\s*\|\s*`enums\.ts`\s*\|)$/m
        return row.test(text)
          ? text.replace(
              row,
              (_, values, tail) =>
                `${values}, \`${n.snake}.created\`, \`${n.snake}.deleted\`${tail}`
            )
          : null
      },
      (text) => intoTable(text, "## API routes", routeRows)
    ),
  }
}

const read = (path) => readFileSync(join(ROOT, path), "utf8")

function stateOf() {
  const source = read("packages/shared/src/types/ids.ts")
  const open = source.indexOf("export const ID_PREFIXES = {")
  const block = source.slice(open, closerOf(source, source.indexOf("{", open)))
  const entries = [...block.matchAll(/^\s*(\w+): "(\w+)"/gm)]
  const guard = read("apps/api/src/common/auth/access.guard.ts")
  const params = guard.indexOf("export const SCOPING_PARAMS")
  const scoping = guard.slice(
    params,
    closerOf(guard, guard.indexOf("= {", params) + 2)
  )
  const quoted = (text, anchor) => {
    const open = text.indexOf(anchor)
    if (open < 0) return []
    const end = closerOf(text, open + anchor.length - 1)
    return [
      ...text.slice(open + anchor.length, end).matchAll(/"([^"]+)"/g),
    ].map(([, word]) => word)
  }
  const gallery = read("apps/web/app/design-system/gallery.ts")
  const routes = read("apps/web/lib/routes.ts")
  const routeKeys = routes.indexOf("export const APP_ROUTES = {")
  return {
    routeKeys: [
      ...routes
        .slice(routeKeys, closerOf(routes, routes.indexOf("{", routeKeys)))
        .matchAll(/^\s*(\w+):/gm),
    ].map(([, key]) => key),
    routeExports: [
      ...routes.matchAll(/^export (?:async )?(?:function|const) (\w+)/gm),
    ].map(([, name]) => name),
    reservedSlugs: quoted(
      read("packages/shared/src/constants/slugs.ts"),
      "export const RESERVED_SLUGS = ["
    ),
    webFeatures: readdirSync(join(ROOT, "apps/web/features")),
    gallerySections: [...gallery.matchAll(/\bid: "([^"]+)"/g)].map(
      ([, id]) => id
    ),
    scopingParams: [...scoping.matchAll(/^\s*(\w+Id): \{/gm)].map(
      ([, param]) => param
    ),
    itemKinds: [...scoping.matchAll(/kind: "(\w+)"/g)].map(([, kind]) => kind),
    idKeys: entries.map(([, key]) => key),
    idPrefixes: entries.map(([, , prefix]) => prefix),
    tables: readdirSync(join(ROOT, "apps/api/src/database/schema")).map(
      (file) => file.replace(/\.ts$/, "")
    ),
  }
}

const HELP = `Adds a tenant resource: table, API module, shared schemas, screens, tests, registry.

  pnpm gen:resource --name "meeting note"

  --name <singular>   the resource in plain words (required)
  --plural <plural>   when adding an "s" is wrong
  --prefix <letters>  its id prefix, e.g. note for note_…; default: the first four letters
  --no-web            leave out its screens: a resource only the API serves
  --dry-run           list what would be written and stop
  --skip-migration    do not generate the migration
  --migration-only    the files are written already: generate the migration and the contract
  --skip-openapi      do not refresh apps/api/openapi.json
`

function main() {
  const args = argsOf(process.argv.slice(2))
  if (args.help) return void process.stdout.write(HELP)
  const problem = problemOf(args, stateOf())
  if (problem) {
    process.stderr.write(`${problem}\n\n${HELP}`)
    process.exit(1)
  }
  const names = namesOf(args)

  if (!args.migrationOnly && !writeFiles(names, args)) return
  finish(names, args)
}

const run = (command, args) => runIn(ROOT, command, args)

/** Writes the new files and the edits; false when it only listed them. */
function writeFiles(names, args) {
  const plan = planned(names, { web: !args.noWeb })
  const files = Object.fromEntries(
    Object.entries(plan.files).map(([path, template]) => [
      path,
      render(readFileSync(join(TEMPLATES, template), "utf8"), names),
    ])
  )
  const { written, exists, stale } = planOf(ROOT, files, plan.edits)
  if (exists.length > 0) {
    process.stderr.write(`${exists[0]} already exists.\n`)
    process.exit(1)
  }
  if (stale.length > 0) {
    process.stderr.write(
      `Nothing was written. These files no longer have the shape this script edits:\n${stale.map((path) => `  ${path}`).join("\n")}\nUpdate scripts/gen-resource.mjs to match them.\n`
    )
    process.exit(1)
  }

  const paths = Object.keys(written)
  if (args.dryRun) {
    process.stdout.write(
      `Would write ${paths.length} files for ${names.humans}:\n${paths.map((path) => `  ${path}`).join("\n")}\n`
    )
    return false
  }
  process.stdout.write(`Wrote ${paths.length} files for ${names.humans}.\n`)
  writePlan(ROOT, written)
  return true
}

/** The migration, with its security SQL, and the OpenAPI contract. */
function finish(names, args) {
  // The schema files import the workspace packages' builds, and so does the API.
  if (!args.skipMigration || !args.skipOpenapi) {
    run("pnpm", ["exec", "turbo", "run", "build", "--filter=./packages/*"])
  }
  if (!args.skipMigration) {
    const sql = securitySql(names, migrationsOf(ROOT))
    if (!sql) {
      throw new Error(
        `The latest item_scope in ${MIGRATIONS} is not written the way this script rebuilds it, so its new branch cannot be added safely. Generate the migration yourself (pnpm --filter api db:generate --name add_${names.snakes}), then add to it enable_tenant_rls for the table and item_scope re-created with a branch for '${names.snake}'.`
      )
    }
    const migration = addMigration(ROOT, `add_${names.snakes}`, sql)
    if (!migration) {
      throw new Error(
        `drizzle-kit wrote no migration. Fix what it reported, then run this again with --migration-only (and the same --name).`
      )
    }
    process.stdout.write(
      `Wrote ${MIGRATIONS}/${migration}, with row-level security.\n`
    )
  }
  if (!args.skipOpenapi) run("pnpm", ["--filter", "api", "openapi"])

  process.stdout.write(
    [
      "",
      `${names.Humans} are in. Next:`,
      args.skipMigration
        ? `  node scripts/gen-resource.mjs --name "${names.human}"${args.plural ? ` --plural "${args.plural.trim()}"` : ""} --migration-only\n                                     its migration, with row-level security; then pnpm db:migrate`
        : "  pnpm db:migrate                    apply the migration (review its SQL first)",
      "  pnpm --filter api test:e2e         the new suite, and the isolation and role walks",
      `  apps/api/src/database/schema/${names.kebabs}.ts   add your columns, then db:generate`,
      `  packages/shared/src/schemas/${names.kebab}.ts    the same fields on the wire`,
      ...(args.noWeb || args.migrationOnly
        ? []
        : [
            `  apps/web/features/${names.kebabs}/   its screens, at /${names.kebabs}: the same fields in its form`,
            "  apps/web/components/app-nav.ts     give it an icon of its own, and a guide page for its empty list",
            "  .agents/skills/replace-example/    put it where the example Projects sits: top bar, onboarding, dashboard",
          ]),
      "  docs/scope/                        write what it is for before you grow it",
      "",
    ].join("\n")
  )
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  try {
    main()
  } catch (error) {
    process.stderr.write(`${error.message}\n`)
    process.exit(1)
  }
}
