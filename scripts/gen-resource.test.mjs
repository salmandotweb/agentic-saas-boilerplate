import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import * as prettier from "prettier"

import {
  beforeEntry,
  beforeRow,
  withImport,
  withNamedImport,
} from "./codegen.mjs"
import {
  argsOf,
  closerOf,
  edits,
  intoBlock,
  intoTable,
  namesOf,
  newFiles,
  planned,
  pluralOf,
  problemOf,
  render,
  securitySql,
  webEdits,
  webFiles,
} from "./gen-resource.mjs"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const read = (path) => readFileSync(join(ROOT, path), "utf8")

/** A file's text as `pnpm format` would leave it; as given where it has no parser. */
async function formatted(path, text) {
  const file = join(ROOT, path)
  const { inferredParser } = await prettier.getFileInfo(file)
  if (!inferredParser) return text
  const options = await prettier.resolveConfig(file)
  return prettier.format(text, { ...options, filepath: file })
}

const STATE = {
  reservedSlugs: ["docs", "settings"],
  webFeatures: ["projects", "widgets"],
  gallerySections: ["buttons"],
  routeKeys: ["dashboard", "projects"],
  routeExports: ["APP_ROUTES", "projectPath", "isAppPath"],
  scopingParams: ["projectId", "generationId"],
  itemKinds: ["project", "ai_generation", "work_order"],
  idKeys: ["user", "workspace"],
  idPrefixes: ["usr", "ws"],
  tables: ["users", "workspaces"],
}

test("reads its options, inline or as the next word", () => {
  assert.deepEqual(argsOf(["--name", "meeting note", "--prefix=mnote"]), {
    dryRun: false,
    migrationOnly: false,
    noWeb: false,
    skipMigration: false,
    skipOpenapi: false,
    name: "meeting note",
    prefix: "mnote",
  })
  assert.equal(argsOf(["--dry-run"]).dryRun, true)
  assert.equal(argsOf(["--no-web"]).noWeb, true)
  assert.equal(argsOf(["--nope"]).unknown, "--nope")
})

test("pluralises the last word, and takes a plural it is given", () => {
  assert.equal(pluralOf("note"), "notes")
  assert.equal(pluralOf("category"), "categories")
  assert.equal(pluralOf("day"), "days")
  assert.equal(pluralOf("inbox"), "inboxes")
  assert.equal(pluralOf("batch"), "batches")
  assert.equal(namesOf({ name: "person", plural: "people" }).camels, "people")
})

test("spells one name every way a template needs it", () => {
  assert.deepEqual(namesOf({ name: "Meeting note" }), {
    camel: "meetingNote",
    camels: "meetingNotes",
    Pascal: "MeetingNote",
    Pascals: "MeetingNotes",
    kebab: "meeting-note",
    kebabs: "meeting-notes",
    snake: "meeting_note",
    snakes: "meeting_notes",
    human: "meeting note",
    humans: "meeting notes",
    Human: "Meeting note",
    Humans: "Meeting notes",
    prefix: "meet",
    a: "a",
  })
  const invoice = namesOf({ name: "invoice", prefix: "inv" })
  assert.equal(invoice.a, "an")
  assert.equal(invoice.prefix, "inv")
  assert.equal(invoice.camel, "invoice")
})

test("refuses a name it cannot use, and says why", () => {
  const problem = (args) => problemOf({ ...argsOf([]), ...args }, STATE)
  assert.match(problem({}), /Pass --name/)
  assert.match(problem({ unknown: "--nope" }), /unknown option --nope/)
  assert.match(problem({ name: "x" }), /plain words/)
  assert.match(problem({ name: "note 2" }), /plain words/)
  assert.match(problem({ name: "project" }), /already an entity/)
  assert.match(problem({ name: "fish", plural: "fish" }), /pass --plural/)
  assert.match(problem({ name: "note", prefix: "N1" }), /lowercase letters/)
  assert.match(problem({ name: "usrling", prefix: "usr" }), /is taken/)
  // A name whose route parameter or item kind another resource answers to.
  assert.match(problem({ name: "generation" }), /already takes ":generationId"/)
  assert.match(
    problem({ name: "work order" }),
    /already has the kind "work_order"/
  )
  assert.equal(problem({ name: "note" }), null)
  assert.equal(problem({ name: "meeting note", prefix: "mnote" }), null)
})

test("refuses screens the web has no room for, and takes the resource without them", () => {
  const problem = (args) => problemOf({ ...argsOf([]), ...args }, STATE)
  // A path the web answers, a feature folder and a gallery section.
  assert.match(problem({ name: "doc" }), /already answers \/docs/)
  assert.match(problem({ name: "widget" }), /features\/widgets already exists/)
  assert.match(problem({ name: "button" }), /section "buttons"/)
  // A route key or a path builder lib/routes.ts already exports.
  assert.match(
    problem({ name: "is app" }),
    /routes\.ts already has "isAppPath"/
  )
  assert.match(
    problem({ name: "dash", plural: "dashboard" }),
    /routes\.ts already has "dashboard"/
  )
  for (const name of ["doc", "widget", "button", "is app"]) {
    assert.equal(problem({ name, noWeb: true }), null)
  }
  // Another plural is another path.
  assert.equal(problem({ name: "doc", plural: "papers" }), null)
})

test("finishes a run only for a resource whose table is written", () => {
  const finish = (name) =>
    problemOf({ ...argsOf(["--migration-only"]), name }, STATE)
  assert.match(finish("note"), /not there yet/)
  assert.equal(finish("user"), '"user" is already an entity.')
  assert.equal(
    problemOf(
      { ...argsOf(["--migration-only"]), name: "note" },
      { ...STATE, tables: ["notes"] }
    ),
    null
  )
})

test("renders a template's placeholders and leaves other text alone", () => {
  const names = namesOf({ name: "meeting note" })
  assert.equal(
    render('index("__snakes___workspace_id_idx") // __Pascal__Row', names),
    'index("meeting_notes_workspace_id_idx") // MeetingNoteRow'
  )
  assert.equal(
    render("payload: { __snake___id: row.id }", names),
    ["payload: { meeting_note_id: row.id }"][0]
  )
  assert.equal(
    render("__dirname and __unknown__", names),
    "__dirname and __unknown__"
  )
})

test("renders every template with nothing left to fill in", () => {
  const names = namesOf({ name: "meeting note" })
  const templates = join(ROOT, "scripts/templates/resource")
  const used = new Set(Object.values(planned(names).files))
  const kept = readdirSync(templates, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      join(entry.parentPath, entry.name)
        .slice(templates.length + 1)
        .replaceAll("\\", "/")
    )
  assert.deepEqual([...used].sort(), kept.sort())
  for (const template of used) {
    const text = render(readFileSync(join(templates, template), "utf8"), names)
    assert.doesNotMatch(text, /__[A-Za-z]+__/, template)
    assert.match(text, /[Mm]eeting/, template)
  }
})

test("finds the bracket that closes a block, past strings and comments", () => {
  const text =
    'a = { b: "}", c: [1, `${d ? `}` : "]"}`], // }\n /* } */ e: 2 } tail'
  assert.equal(text[closerOf(text, text.indexOf("{"))], "}")
  assert.equal(text.slice(closerOf(text, text.indexOf("{")) + 1), " tail")
  assert.equal(closerOf("{ never closed", 0), -1)
})

test("adds an entry as the last one of a block, with the comma it needs", () => {
  assert.equal(
    intoBlock('const A = [\n  "x"\n]\n', "const A = [", '  "y",'),
    'const A = [\n  "x",\n  "y",\n]\n'
  )
  assert.equal(
    intoBlock("const A = {\n  x: 1,\n}\n", /const A = \{/, "  y: 2,"),
    "const A = {\n  x: 1,\n  y: 2,\n}\n"
  )
  assert.equal(
    intoBlock("class A {\n  x() {}\n}\n", "class A {", "  y() {}", {
      list: false,
    }),
    "class A {\n  x() {}\n  y() {}\n}\n"
  )
  assert.equal(intoBlock("const B = []", "const A = [", "1"), null)
})

test("adds a row after the last row of the table under a heading", () => {
  const doc = "## One\n\n| a |\n| - |\n| 1 |\n\ntext\n\n## Two\n\n| b |\n"
  assert.equal(
    intoTable(doc, "## One", "| 2 |"),
    "## One\n\n| a |\n| - |\n| 1 |\n| 2 |\n\ntext\n\n## Two\n\n| b |\n"
  )
  assert.equal(intoTable(doc, "## Three", "| 2 |"), null)
})

// The drift guard: each edit runs against the file as the repository has it.
// A refactor that moves or renames what an edit looks for fails here, rather
// than on the first `pnpm gen:resource` after it.
test("registers a resource in every list the repository keeps", () => {
  const names = namesOf({ name: "meeting note", prefix: "mnote" })
  for (const all of [edits(names), webEdits(names)]) {
    for (const [path, edit] of Object.entries(all)) {
      const before = read(path)
      const after = edit(before)
      assert.notEqual(after, null, `${path} no longer has the shape it edits`)
      assert.ok(after.length > before.length, path)
      assert.match(after, /meeting[-_ ]?note|MeetingNote/i, path)
    }
  }
})

test("adds the isolation suite's row and its item_scope case", () => {
  const path = "apps/api/test/row-level-security.int-spec.ts"
  const after = edits(namesOf({ name: "meeting note" }))[path](read(path))
  assert.match(after, /\n {2}meeting_notes: \(db, home\) =>\n/)
  assert.match(
    after,
    /it\("scopes a meeting note by its id alone through item_scope, with no Project"/
  )
  // The function's schema is the one the suite already names.
  const scope = /select \* from (\w+)\.item_scope\(/.exec(read(path))[1]
  assert.ok(after.trimEnd().endsWith("})"))
  assert.equal(
    after.split(`select * from ${scope}.item_scope(`).length,
    read(path).split(`select * from ${scope}.item_scope(`).length + 1
  )
  assert.match(after, /scopeOf\("meeting_note", row!\.id\)/)
})

test("writes each registration where it belongs", () => {
  const names = namesOf({ name: "meeting note", prefix: "mnote" })
  const all = edits(names)
  const edited = (path) => all[path](read(path))

  assert.match(
    edited("packages/shared/src/types/ids.ts"),
    /ID_PREFIXES = \{[^}]*meetingNote: "mnote",\s*\} as const/
  )
  assert.match(
    edited("packages/shared/src/constants/enums.ts"),
    /"meeting_note\.created",\s*"meeting_note\.deleted",\s*\] as const/
  )
  const roles = edited("apps/api/src/modules/workspaces/core/roles.ts")
  assert.match(roles, /\| "meeting_note:read"\n {2}\| "meeting_note:write"\n/)
  assert.match(
    roles,
    /const VIEWER: Permission\[\] = \[[^\]]*"meeting_note:read",\s*\]/
  )
  assert.match(
    roles,
    /const MEMBER: Permission\[\] = \[[^\]]*"meeting_note:write",\s*\]/
  )
  assert.match(
    edited("apps/api/src/modules/workspaces/workspaces.repository.ts"),
    // Wherever the formatter broke the union's lines: a project that has
    // generated resources runs this guard too.
    /export type ItemKind =[\s|"\w]*\| "meeting_note"\n/
  )
  const app = edited("apps/api/src/app.module.ts")
  assert.match(
    app,
    /^import \{ MeetingNotesModule \} from "\.\/modules\/meeting-notes\/meeting-notes\.module\.js"$/m
  )
  assert.match(app, /imports: \[[^\]]*MeetingNotesModule,\s*\]/)

  const registry = edited("docs/architecture/00-registry.md")
  assert.match(
    registry,
    /\| Meeting note \| `meeting_notes` \| `mnote_` \| yes \|/
  )
  assert.match(registry, /`meeting_note:read` \(`viewer`\)/)
  assert.match(registry, /`meeting_note:write` \(`member`\)/)
  assert.match(
    registry,
    /`meeting_note\.created`, `meeting_note\.deleted`\s*\| `enums\.ts`/
  )
  for (const route of [
    "| `GET` | `/workspaces/:workspaceId/meeting-notes` | session | viewer |",
    "| `POST` | `/workspaces/:workspaceId/meeting-notes` | session | member |",
    "| `GET` | `/meeting-notes/:meetingNoteId` | session | viewer |",
    "| `PATCH` | `/meeting-notes/:meetingNoteId` | session | member |",
    "| `DELETE` | `/meeting-notes/:meetingNoteId` | session | member |",
  ]) {
    assert.ok(registry.includes(route), route)
  }
})

test("adds an entry ahead of a known one, on its own line or on the entry's", () => {
  // One to a line: the new ones take the found entry's indent.
  assert.equal(
    beforeEntry('const A = [\n  "a",\n  "z",\n]\n', "const A = [", /"z"/, [
      '"m",',
      '"n",',
    ]),
    'const A = [\n  "a",\n  "m",\n  "n",\n  "z",\n]\n'
  )
  // All on one line: they join it, for the formatter to break.
  assert.equal(
    beforeEntry('for (const x of ["a", "z"]) {}', /of \[/, /"z"/, '"m",'),
    'for (const x of ["a", "m", "z"]) {}'
  )
  // The first entry of a list that opens and fills one line.
  assert.equal(
    beforeEntry('const A = ["z", "b"]', "const A = [", /"z"/, '"m",'),
    'const A = ["m", "z", "b"]'
  )
  // Only inside the anchor's own block.
  assert.equal(
    beforeEntry(
      'const A = ["a"]\nconst B = ["z"]',
      "const A = [",
      /"z"/,
      '"m",'
    ),
    null
  )
  assert.equal(beforeEntry("const B = []", "const A = [", /"z"/, '"m",'), null)
})

test("adds a name to an import however it is laid out, once", () => {
  const multi = 'import {\n  A,\n  type B,\n} from "lib"\n'
  assert.equal(
    withNamedImport(multi, "C", "lib"),
    'import {\n  A,\n  type B,\n  C,\n} from "lib"\n'
  )
  assert.equal(
    withNamedImport('import { A } from "@/lib/routes"\n', "C", "@/lib/routes"),
    'import {\n  A,\n  C,\n} from "@/lib/routes"\n'
  )
  // Already there, as a whole name: nothing to add.
  assert.equal(withNamedImport(multi, "A", "lib"), multi)
  assert.match(withNamedImport('import { AB } from "lib"', "A", "lib"), / A,/)
  assert.equal(withNamedImport('import x from "lib"', "A", "lib"), null)
})

test("adds an import after the last one, past one that spans lines", () => {
  assert.equal(
    withImport(
      'import a from "a"\nimport {\n  b,\n} from "b"\n\nconst c = await import("c")\n',
      'import d from "d"'
    ),
    'import a from "a"\nimport {\n  b,\n} from "b"\nimport d from "d"\n\nconst c = await import("c")\n'
  )
  assert.equal(withImport("const a = 1\n", 'import d from "d"'), null)
})

test("adds a row ahead of a known one in the table under a heading", () => {
  const doc = "## One\n\n| a |\n| - |\n| 1 |\n| 9 |\n\n## Two\n\n| 7 |\n"
  assert.equal(
    beforeRow(doc, "## One", /^\| 9 \|/, ["| 2 |", "| 3 |"]),
    "## One\n\n| a |\n| - |\n| 1 |\n| 2 |\n| 3 |\n| 9 |\n\n## Two\n\n| 7 |\n"
  )
  // A row of the next section's table is not this one's.
  assert.equal(beforeRow(doc, "## One", /^\| 7 \|/, "| 2 |"), null)
  assert.equal(beforeRow(doc, "## Three", /^\| 9 \|/, "| 2 |"), null)
})

test("writes each screen's registration where it belongs, ahead of /settings", () => {
  const names = namesOf({ name: "meeting note", prefix: "mnote" })
  const all = webEdits(names)
  const edited = (path) => all[path](read(path))

  const routes = edited("apps/web/lib/routes.ts")
  assert.match(
    routes,
    /APP_ROUTES = \{[^}]*meetingNotes: "\/meeting-notes",\s*settings: "\/settings",/
  )
  assert.match(
    routes,
    /"\/meeting-notes",\s*"\/meeting-notes\/:meetingNoteId",\s*"\/settings",/
  )
  assert.match(
    routes,
    /export function meetingNotePath\(meetingNoteId: string\): string \{\n {2}return `\$\{APP_ROUTES\.meetingNotes\}\/\$\{encodeURIComponent\(meetingNoteId\)\}`\n\}\n$/
  )
  assert.match(
    edited("packages/shared/src/constants/slugs.ts"),
    /"meeting-notes",\s*"settings",/
  )
  assert.match(
    edited("apps/web/lib/roles.ts"),
    /editMeetingNotes: "member",\s*\} as const satisfies/
  )

  const nav = edited("apps/web/components/app-nav.ts")
  assert.match(nav, /\bBoxIcon\b[^}]*\} from "lucide-react"/)
  assert.match(
    nav,
    /APP_NAV: readonly AppNavItem\[\] = \[[\s\S]*?\{ href: APP_ROUTES\.meetingNotes, label: "Meeting notes", icon: BoxIcon \},\s*\]\n/
  )
  const sidebar = edited("apps/web/components/app-sidebar.test.tsx")
  assert.match(
    sidebar,
    /\["Meeting notes", "\/meeting-notes"\],\s*\["Settings", "\/settings"\],/
  )
  assert.match(sidebar, /"Meeting notes",\s*"Settings",?\s*\]\) \{/)

  const palette = edited("apps/web/components/palette-commands.ts")
  assert.match(palette, /\bmeetingNotePath\b[^}]*\} from "@\/lib\/routes"/)
  assert.match(
    palette,
    /\[APP_ROUTES\.meetingNotes\]: \{ label: "Meeting notes" \},\s*\}\n/
  )
  assert.match(
    palette,
    /\{ prefix: ID_PREFIXES\.meetingNote, noun: "meeting note", path: meetingNotePath \},\s*\] as const/
  )
  assert.match(
    edited("apps/web/components/palette-commands.test.ts"),
    /APP_ROUTES\.meetingNotes,\s*SETTINGS_ROUTES\.general,/
  )
  assert.match(
    edited("apps/web/app/screens.test.ts"),
    /"\/meeting-notes",\s*"\/meeting-notes\/:meetingNoteId",\s*"\/settings",/
  )
  assert.match(
    edited("apps/web/app/route-boundaries.test.tsx"),
    /"\(app\)\/meeting-notes",\s*"\(app\)\/meeting-notes\/\[meetingNoteId\]",\s*"\(app\)\/settings",/
  )

  const empties = edited("apps/web/app/empty-states.test.tsx")
  assert.match(
    empties,
    /^import \{ MeetingNoteList \} from "@\/features\/meeting-notes\/components\/meeting-note-list"$/m
  )
  assert.match(empties, /"\/meeting-notes, none yet, for a member",/)
  assert.match(
    empties,
    /"\/meeting-notes, none yet, for a viewer",\n {4}\(\) => <MeetingNoteList meetingNotes=\{\[\]\} \/>,\n {2}\],\n\]/
  )

  const unknown = edited("apps/web/app/(app)/unknown-id.test.tsx")
  assert.match(
    unknown,
    /const \{ default: MeetingNotePage \} = await import\("\.\/meeting-notes\/\[meetingNoteId\]\/page"\)\nconst \{ default: AppNotFound \}/
  )
  assert.match(
    unknown,
    /MeetingNotePage\(\{ params: Promise\.resolve\(\{ meetingNoteId: id \}\) \}\),\n {2}\],\n\] as const/
  )

  assert.match(
    edited("apps/web/app/design-system/gallery.ts"),
    /\{ id: "meeting-notes", label: "Meeting notes", group: "Screens" \},\s*\] as const satisfies/
  )
  const showcase = edited("apps/web/app/design-system/showcase.tsx")
  assert.match(
    showcase,
    /^import \{ MeetingNotesSection \} from "\.\/sections\/meeting-notes"$/m
  )
  assert.match(showcase, /<MeetingNotesSection \/>\n\s*<\/main>/)

  // Both rows, ahead of the settings row and nowhere else in the registry.
  const registry = edited("docs/architecture/00-registry.md").split("\n")
  const at = registry.findIndex((line) =>
    line.startsWith("| `/meeting-notes` |")
  )
  assert.ok(at > 0)
  assert.match(
    registry[at + 1],
    /^\| `\/meeting-notes\/:meetingNoteId` \| app \|/
  )
  assert.match(registry[at + 2], /^\| `\/settings`\s+\| app/)
  assert.equal(
    registry.findLastIndex((line) => line.trim() === "## Web routes") < at,
    true
  )
})

test("plans a resource's screens with it, and none of them with --no-web", () => {
  const names = namesOf({ name: "meeting note" })
  const whole = planned(names)
  const bare = planned(names, { web: false })

  assert.deepEqual(Object.keys(bare.files), Object.keys(newFiles(names)))
  assert.deepEqual(Object.keys(bare.edits), Object.keys(edits(names)))
  assert.deepEqual(Object.keys(whole.files), [
    ...Object.keys(newFiles(names)),
    ...Object.keys(webFiles(names)),
  ])
  for (const path of Object.keys(webEdits(names))) {
    assert.ok(path in whole.edits, path)
  }
  // The registry both edit: its API rows and its web rows, in one pass.
  const registry = whole.edits["docs/architecture/00-registry.md"](
    read("docs/architecture/00-registry.md")
  )
  assert.match(registry, /\| `GET` \| `\/meeting-notes\/:meetingNoteId` \|/)
  assert.match(registry, /\| `\/meeting-notes\/:meetingNoteId` \| app \|/)
  // The two screens, each with both boundaries.
  for (const route of ["meeting-notes", "meeting-notes/[meetingNoteId]"]) {
    for (const file of ["page.tsx", "loading.tsx", "error.tsx"]) {
      assert.ok(`apps/web/app/(app)/${route}/${file}` in whole.files, file)
    }
  }
})

test("lists every file a run would write, and no screen with --no-web", () => {
  // The command itself, against this repository as it stands: a name no
  // product is likely to have taken, so it holds once resources are in.
  const name = "guard probe"
  const dryRun = (...flags) => {
    const result = spawnSync(
      process.execPath,
      [
        join(ROOT, "scripts/gen-resource.mjs"),
        "--name",
        name,
        "--dry-run",
        ...flags,
      ],
      { encoding: "utf8" }
    )
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trimEnd().split("\n")
  }
  const names = namesOf({ name })

  const [summary, ...listed] = dryRun()
  const whole = planned(names)
  const paths = [...Object.keys(whole.files), ...Object.keys(whole.edits)]
  assert.equal(summary, `Would write ${paths.length} files for guard probes:`)
  assert.deepEqual(listed.map((line) => line.trim()).sort(), paths.sort())

  const [, ...bare] = dryRun("--no-web")
  const web = new Set([
    ...Object.keys(webFiles(names)),
    ...Object.keys(webEdits(names)).filter((path) => !(path in edits(names))),
  ])
  assert.equal(bare.length, paths.length - web.size)
  for (const line of bare) assert.equal(web.has(line.trim()), false, line)
})

test("gives a new table row-level security and its item_scope branch", () => {
  const names = namesOf({ name: "meeting note" })
  const migrations = readdirSync(join(ROOT, "apps/api/drizzle"))
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((file) => read(`apps/api/drizzle/${file}`))
  const sql = securitySql(names, migrations)

  assert.match(sql, /enable_tenant_rls\('public\.meeting_notes'\);/)
  assert.match(
    sql,
    /CREATE OR REPLACE FUNCTION \w+\.item_scope\(item_kind text, item_id uuid\)/
  )
  assert.match(sql, /SECURITY DEFINER/)
  // Every branch the function already had, then the new one, last.
  assert.match(sql, /WHERE item_kind = 'project' AND p\.id = item_id\n/)
  assert.match(
    sql,
    /UNION ALL\n {2}SELECT t\.workspace_id, NULL::uuid FROM public\.meeting_notes t\n {2}WHERE item_kind = 'meeting_note' AND t\.id = item_id;\n\$\$;\n$/
  )
  assert.equal(sql.match(/\$\$/g).length, 2)
  assert.equal(securitySql(names, ["CREATE TABLE a ();"]), null)
})

test("writes no SQL rather than SQL that lacks the branch", () => {
  const names = namesOf({ name: "note" })
  const good =
    "CREATE FUNCTION app_private.item_scope(item_kind text, item_id uuid)\nRETURNS TABLE(workspace_id uuid, project_id uuid)\nLANGUAGE sql AS $$\n  SELECT p.workspace_id, p.id FROM public.projects p\n  WHERE item_kind = 'project' AND p.id = item_id;\n$$;"
  assert.match(securitySql(names, [good]), /item_kind = 'note'/)

  // A later migration re-defines the function in a spelling this does not
  // read: rebuilding from the older one would drop what the later one did.
  const quoted = good.replace(
    "app_private.item_scope",
    '"app_private"."item_scope"'
  )
  assert.equal(securitySql(names, [good, quoted]), null)
  assert.equal(
    securitySql(names, [good, good.replace("item_kind text", "kind text")]),
    null
  )
  // A body with no statement end before the closing quote has nowhere for
  // the branch to go.
  assert.equal(
    securitySql(names, [good.replace("item_id;\n$$;", "item_id\n$$;")]),
    null
  )
  // A migration that only grants on the function is not a definition.
  assert.match(
    securitySql(names, [
      good,
      "GRANT EXECUTE ON FUNCTION app_private.item_scope(text, uuid) TO app_runtime;",
    ]),
    /item_kind = 'note'/
  )
})

test("adds an item kind however the formatter laid the union out", () => {
  const path = "apps/api/src/modules/workspaces/workspaces.repository.ts"
  const edit = edits(namesOf({ name: "meeting note" }))[path]
  const file = (union) => `/** Kinds. */\n${union}\n\nexport interface X {}\n`
  for (const union of [
    'export type ItemKind = "project" | "ai_generation"',
    'export type ItemKind =\n  "project" | "ai_generation" | "conversation" | "message" | "upload"',
    'export type ItemKind =\n  | "project"\n  | "ai_generation"\n  | "conversation"',
  ]) {
    assert.equal(edit(file(union)), file(`${union} | "meeting_note"`))
  }
})

// The first resource leaves every registry as the formatter writes it, which
// is not always how it was found: a union that outgrew its line moves under
// its `=`. The second resource's edits meet that text, not today's.
test("registers a second resource in what the formatter made of the first", async () => {
  // With their screens: every web list is edited twice too.
  const first = planned(
    namesOf({ name: "meeting note", prefix: "mnote" })
  ).edits
  const second = planned(namesOf({ name: "work order" })).edits
  // A statement the formatter guards with a leading `;` is one an edit split.
  const guarded = (text) => (text.match(/^;/gm) ?? []).length
  for (const path of Object.keys(first)) {
    const before = read(path)
    const once = await formatted(path, first[path](before))
    const again = second[path](once)
    assert.notEqual(again, null, `${path}: nothing for a second edit to add to`)
    const twice = await formatted(path, again)
    assert.match(twice, /meeting[-_ ]?note|MeetingNote/i, path)
    assert.match(twice, /work[-_ ]?order|WorkOrder/i, path)
    assert.equal(guarded(twice), guarded(before), `${path}: a split statement`)
    // The first resource stays ahead of the second, and both of what follows.
    assert.ok(
      twice.search(/meeting[-_ ]?note|MeetingNote/i) <
        twice.search(/work[-_ ]?order|WorkOrder/i),
      `${path}: out of order`
    )
  }
})

test("builds on the branch an earlier resource added", () => {
  const first = securitySql(namesOf({ name: "note" }), [
    "CREATE FUNCTION app_private.item_scope(item_kind text, item_id uuid)\nRETURNS TABLE(workspace_id uuid, project_id uuid)\nLANGUAGE sql AS $$\n  SELECT p.workspace_id, p.id FROM public.projects p\n  WHERE item_kind = 'project' AND p.id = item_id;\n$$;",
  ])
  const second = securitySql(namesOf({ name: "tag" }), [first])
  assert.match(second, /app_private\.enable_tenant_rls\('public\.tags'\)/)
  assert.match(
    second,
    /item_kind = 'project'[\s\S]*item_kind = 'note'[\s\S]*item_kind = 'tag' AND t\.id = item_id;\n\$\$;\n$/
  )
  assert.equal(second.match(/UNION ALL/g).length, 2)
})
