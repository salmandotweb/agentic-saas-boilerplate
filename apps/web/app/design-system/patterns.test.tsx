import { existsSync, readdirSync, readFileSync } from "node:fs"
import { basename, dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

import { render } from "@testing-library/react"
import ts from "typescript"
import { beforeAll, describe, expect, it, vi } from "vitest"

import { Showcase } from "./showcase"

/**
 * Scope 08's "Empty states and the gallery" row: `/design-system` shows every
 * empty, loading and error pattern the app draws — its own, beside the
 * `packages/ui` components `gallery.test.ts` holds it to. Each pattern is
 * found in the source rather than listed by hand, so one added without a
 * specimen fails here:
 *
 * - every route boundary under `app/` — each `loading.tsx`, `error.tsx` and
 *   `not-found.tsx` — and every `Suspense` fallback a page streams behind:
 *   the gallery renders the same component with the same variant props, or,
 *   for a boundary that draws its own markup, the boundary itself;
 * - every `EmptyState` a module renders, by its title and its sentence —
 *   each branch of a `?:` that picks between two — or, where the title is
 *   worked out at run time, by the component that draws it being rendered;
 * - every panel's failure (`PanelError`), by what it names, and a route's
 *   and a panel's failure each both failed and refused (a 403 names the
 *   role and offers no retry);
 * - every state a component draws from a prop's `status` — loading, failed,
 *   refused, but also sending, saving, submitting, creating, checking, sent
 *   and expired, whatever the word: the audit log, the sessions list, the
 *   `/verify` card, a form's pending label, an invitation's address still
 *   sending — found by the comparison or the `case` on it (through the
 *   components of the same file that pass the prop on) and matched by a
 *   specimen of the exported component that sets the prop to that status;
 * - every failure a screen is handed in a prop — a form's `failure` and
 *   `serverErrors`, a card's `renameFailure`, a dialog's `removeFailure`
 *   inside its `actions` — found where the app passes it, and matched by a
 *   specimen of the same component that sets it to something to draw, so a
 *   shared `FormFailure` shown once does not stand in for every form;
 * - every `Skeleton`, which must be a boundary's or a fallback's (held by
 *   the first check) or sit under a status a prop sets (held by the one
 *   before), and every `role="alert"`, which must be drawn by a component
 *   the gallery renders, itself or through one that renders it.
 */

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const APP = join(WEB, "app")
const GALLERY = join(APP, "design-system")
const UI_SRC = resolve(WEB, "../../packages/ui/src")

vi.mock("next/navigation", () => ({
  usePathname: () => "/design-system",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))

beforeAll(() => {
  // jsdom has none of these; the gallery's Sidebar, scroll area and command
  // list ask (as in `showcase.test.tsx`).
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.getAnimations = vi.fn(() => [])
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }))
  )
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
})

/* ---------------------------------------------------------------- source */

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? filesUnder(path) : [path]
  })
}

function nameOf(file: string): string {
  return relative(WEB, file).replaceAll("\\", "/")
}

const isModule = (file: string) =>
  /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file)

/** The app's own modules: no test, no fixture, nothing of the gallery's. */
const SOURCES = ["app", "components", "features"]
  .flatMap((dir) => filesUnder(join(WEB, dir)))
  .filter(
    (file) =>
      isModule(file) &&
      basename(file) !== "fixtures.ts" &&
      !file.startsWith(GALLERY + sep)
  )

/** The gallery's own modules, whose specimens are the patterns shown. */
const GALLERY_SOURCES = filesUnder(GALLERY).filter(isModule)

const EXTENSIONS = ["", ".tsx", ".ts", "/index.tsx", "/index.ts"]

/** A module specifier as a file in `apps/web` or `packages/ui`, or null. */
function resolveModule(from: string, specifier: string): string | null {
  let base: string | null = null
  if (specifier.startsWith("@/")) base = join(WEB, specifier.slice(2))
  else if (specifier.startsWith("@acme/ui/")) {
    base = join(UI_SRC, specifier.slice("@acme/ui/".length))
  } else if (specifier.startsWith(".")) {
    base = resolve(dirname(from), specifier)
  }
  if (base === null) return null
  for (const extension of EXTENSIONS) {
    const file = resolve(`${base}${extension}`)
    if (existsSync(file) && /\.tsx?$/.test(file)) return file
  }
  return null
}

const parsed = new Map<string, ts.SourceFile>()
/** Each parsed tree's path as this file spells it, which the parser may not keep. */
const pathOf = new WeakMap<ts.SourceFile, string>()

function parse(file: string, text?: string): ts.SourceFile {
  let source = parsed.get(file)
  if (!source) {
    source = ts.createSourceFile(
      file,
      text ?? readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
      file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    )
    parsed.set(file, source)
    pathOf.set(source, file)
  }
  return source
}

/** A component, by the module that defines it and its exported name. */
type Component = { module: string; name: string }

/** Each imported binding in `file`, by its local name. */
function bindingsOf(file: string): Map<string, Component> {
  const bindings = new Map<string, Component>()
  for (const statement of parse(file).statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !statement.importClause
    ) {
      continue
    }
    const defining = resolveModule(file, statement.moduleSpecifier.text)
    if (defining === null) continue
    const { name, namedBindings } = statement.importClause
    if (name) bindings.set(name.text, { module: defining, name: "default" })
    if (namedBindings && ts.isNamedImports(namedBindings)) {
      for (const element of namedBindings.elements) {
        bindings.set(element.name.text, {
          module: defining,
          name: (element.propertyName ?? element.name).text,
        })
      }
    }
  }
  return bindings
}

type Literal = string | number | boolean

/** One JSX element of `file` that names a component. */
type Use = {
  file: string
  node: ts.JsxOpeningLikeElement
  /** The tag as written: an import, or a component of the same file. */
  tag: string
  component: Component
  /** Each attribute: its literal value, or null when it is an expression. */
  props: Map<string, Literal | null>
}

function literalOf(attribute: ts.JsxAttribute): Literal | null {
  const { initializer } = attribute
  if (!initializer) return true
  if (ts.isStringLiteral(initializer)) return initializer.text
  if (ts.isJsxExpression(initializer) && initializer.expression) {
    const value = initializer.expression
    if (ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value))
      return value.text
    if (ts.isNumericLiteral(value)) return Number(value.text)
    if (value.kind === ts.SyntaxKind.TrueKeyword) return true
    if (value.kind === ts.SyntaxKind.FalseKeyword) return false
  }
  return null
}

function elementUse(file: string, node: ts.JsxOpeningLikeElement): Use | null {
  if (!ts.isIdentifier(node.tagName) || !/^[A-Z]/.test(node.tagName.text)) {
    return null
  }
  const tag = node.tagName.text
  const component = bindingsOf(file).get(tag) ?? { module: file, name: tag }
  const props = new Map<string, Literal | null>()
  for (const attribute of node.attributes.properties) {
    if (ts.isJsxAttribute(attribute)) {
      props.set(attribute.name.getText(), literalOf(attribute))
    }
  }
  return { file, node, tag, component, props }
}

const usesCache = new Map<string, Use[]>()

/** Every JSX element in `file` that names a component. */
function usesIn(file: string): Use[] {
  let uses = usesCache.get(file)
  if (!uses) {
    const found: Use[] = []
    const visit = (node: ts.Node) => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const use = elementUse(file, node)
        if (use) found.push(use)
      }
      ts.forEachChild(node, visit)
    }
    visit(parse(file))
    uses = found
    usesCache.set(file, uses)
  }
  return uses
}

function lineOf(use: Use): string {
  const source = parse(use.file)
  const { line } = source.getLineAndCharacterOfPosition(use.node.getStart())
  return `${nameOf(use.file)}:${line + 1}`
}

/* -------------------------------------------------------------- patterns */

/**
 * What a specimen fills in but does not choose: the failure it shows, its
 * retry, the reader's name for the subject, the frame it sits in (the
 * gallery shows the root pages `as="div"`, inside its own `<main>`), and
 * the published legal pages a page reads on the server for the footer,
 * whose two looks the Legal pages section shows.
 */
const CONTENT_PROPS = new Set([
  "error",
  "retry",
  "what",
  "as",
  "className",
  "legalLinks",
])

/** A pattern: a component and the props that pick its variant. */
type Pattern = {
  where: string
  component: Component
  variant: Record<string, Literal>
}

function variantOf(use: Use): Record<string, Literal> | string {
  const variant: Record<string, Literal> = {}
  for (const [name, value] of use.props) {
    if (CONTENT_PROPS.has(name)) continue
    if (value === null) {
      return `${lineOf(use)}: <${use.tag} ${name}={…}> is not a literal, so its variant cannot be matched`
    }
    variant[name] = value
  }
  return variant
}

const isAppModule = (module: string) => module.startsWith(WEB + sep)

/** The first element a boundary renders. */
function rootElement(file: string): ts.JsxOpeningLikeElement {
  let root: ts.JsxOpeningLikeElement | undefined
  const visit = (node: ts.Node) => {
    if (root) return
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      root = node
      return
    }
    ts.forEachChild(node, visit)
  }
  visit(parse(file))
  if (!root) throw new Error(`${nameOf(file)} renders nothing`)
  return root
}

/**
 * A boundary's pattern: the app component it renders, with its variant; or,
 * when it draws its own markup (a primitive, or elements), the boundary
 * itself, which the gallery then renders whole.
 */
function boundaryPattern(file: string): Pattern | string {
  const use = elementUse(file, rootElement(file))
  if (
    use &&
    isAppModule(use.component.module) &&
    use.component.module !== file
  ) {
    const variant = variantOf(use)
    return typeof variant === "string"
      ? variant
      : { where: nameOf(file), component: use.component, variant }
  }
  return {
    where: nameOf(file),
    component: { module: file, name: "default" },
    variant: {},
  }
}

const BOUNDARY_FILES = filesUnder(APP).filter(
  (file) =>
    /^(loading|error|not-found)\.tsx$/.test(basename(file)) &&
    !file.startsWith(GALLERY + sep)
)

/** Every `<Suspense fallback={<X />}>` in the app's own modules. */
function fallbackPatterns(): (Pattern | string)[] {
  const found: (Pattern | string)[] = []
  for (const file of SOURCES) {
    const visit = (node: ts.Node) => {
      if (
        ts.isJsxAttribute(node) &&
        node.name.getText() === "fallback" &&
        node.parent.parent.tagName.getText() === "Suspense"
      ) {
        const expression =
          node.initializer && ts.isJsxExpression(node.initializer)
            ? node.initializer.expression
            : undefined
        const element =
          expression && ts.isJsxElement(expression)
            ? expression.openingElement
            : expression && ts.isJsxSelfClosingElement(expression)
              ? expression
              : undefined
        const use = element ? elementUse(file, element) : null
        if (!use || !isAppModule(use.component.module)) {
          found.push(
            `${nameOf(file)}: a Suspense fallback that is not an app component of its own, so the gallery cannot show it`
          )
        } else {
          const variant = variantOf(use)
          found.push(
            typeof variant === "string"
              ? variant
              : { where: lineOf(use), component: use.component, variant }
          )
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(parse(file))
  }
  return found
}

const GALLERY_USES = GALLERY_SOURCES.flatMap(usesIn)

const sameComponent = (a: Component, b: Component) =>
  a.module === b.module && a.name === b.name

function describePattern({ component, variant }: Pattern): string {
  const props = Object.entries(variant)
    .map(([name, value]) =>
      typeof value === "string" ? `${name}="${value}"` : `${name}={${value}}`
    )
    .join(" ")
  const tag =
    component.name === "default" ? nameOf(component.module) : component.name
  return `<${tag}${props ? ` ${props}` : ""}>`
}

/** Each pattern no gallery specimen renders, with the variant it picks. */
function missingFromGallery(patterns: readonly (Pattern | string)[]): string[] {
  return patterns.flatMap((pattern) => {
    if (typeof pattern === "string") return [pattern]
    const shown = GALLERY_USES.some((use) => {
      if (!sameComponent(use.component, pattern.component)) return false
      const variant = variantOf(use)
      return (
        typeof variant !== "string" &&
        JSON.stringify(Object.entries(variant).sort()) ===
          JSON.stringify(Object.entries(pattern.variant).sort())
      )
    })
    return shown ? [] : [`${pattern.where}: ${describePattern(pattern)}`]
  })
}

/* ------------------------------------------------ empties and failures */

const EMPTY_STATE: Component = {
  module: join(UI_SRC, "components", "empty-state.tsx"),
  name: "EmptyState",
}
const PANEL_ERROR_MODULE = join(WEB, "components", "panel-error.tsx")
const PANEL_ERRORS: readonly Component[] = [
  "PanelError",
  "ServerPanelError",
].map((name) => ({ module: PANEL_ERROR_MODULE, name }))

/** The function component a JSX element sits in, by its name. */
function enclosingComponent(node: ts.Node): string | null {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isFunctionDeclaration(at) && at.name) return at.name.text
    if (
      (ts.isArrowFunction(at) || ts.isFunctionExpression(at)) &&
      ts.isVariableDeclaration(at.parent) &&
      ts.isIdentifier(at.parent.name)
    ) {
      return at.parent.name.text
    }
  }
  return null
}

/** The expression an attribute forwards, when it is one of its own props. */
function forwarded(use: Use, name: string): string | null {
  const attribute = use.node.attributes.properties.find(
    (property): property is ts.JsxAttribute =>
      ts.isJsxAttribute(property) && property.name.getText() === name
  )
  const expression =
    attribute?.initializer && ts.isJsxExpression(attribute.initializer)
      ? attribute.initializer.expression
      : undefined
  return expression && ts.isIdentifier(expression) ? expression.text : null
}

/**
 * The strings a `?:` of string literals can give, branch by branch — the
 * audit log's `filtered ? "No events match these filters" : "Nothing yet"` —
 * or null when any branch is worked out at run time.
 */
function literalBranches(node: ts.Expression | undefined): string[] | null {
  if (!node) return null
  const expression = unwrap(node)
  if (ts.isStringLiteralLike(expression)) return [expression.text]
  if (!ts.isConditionalExpression(expression)) return null
  const whenTrue = literalBranches(expression.whenTrue)
  const whenFalse = literalBranches(expression.whenFalse)
  return whenTrue && whenFalse ? [...whenTrue, ...whenFalse] : null
}

/**
 * Each value `use` gives the prop `name`: its literal, each branch of a `?:`
 * between literals, or — when it passes on a prop of the component it sits
 * in — the literal each caller in the same file gives.
 */
function valuesOf(use: Use, name: string): (Literal | null)[] {
  const literal = use.props.get(name)
  if (literal !== undefined && literal !== null) return [literal]
  const branches = literalBranches(attributeValue(use, name))
  if (branches) return branches
  const passed = forwarded(use, name)
  const owner = enclosingComponent(use.node)
  if (passed === null || owner === null) return [null]
  const callers = usesIn(use.file).filter((caller) => caller.tag === owner)
  return callers.length > 0
    ? callers.map((caller) => caller.props.get(passed) ?? null)
    : [null]
}

/**
 * An `EmptyState` a module draws: its title and sentence where the source
 * says them, or `title: null` where the title is worked out at run time
 * (`PlanFeatureNotice`'s names its feature and plan), which the gallery
 * then shows by rendering the component that draws it.
 */
type Empty = {
  where: string
  node: ts.Node
  title: string | null
  description: string | null
}

function emptiesIn(file: string): Empty[] {
  return usesIn(file)
    .filter((use) => sameComponent(use.component, EMPTY_STATE))
    .flatMap((use) => {
      const titles = valuesOf(use, "title")
      const descriptions = valuesOf(use, "description")
      return titles.map((title, index) => {
        const description = descriptions[index] ?? descriptions[0]
        return {
          where: lineOf(use),
          node: use.node,
          title: typeof title === "string" ? title : null,
          description: typeof description === "string" ? description : null,
        }
      })
    })
}

function panelsIn(file: string): string[] {
  if (file === PANEL_ERROR_MODULE) return []
  return usesIn(file)
    .filter((use) =>
      PANEL_ERRORS.some((panel) => sameComponent(use.component, panel))
    )
    .map((use) => {
      const what = use.props.get("what")
      if (typeof what !== "string") {
        throw new Error(
          `${lineOf(use)}: a PanelError whose "what" is not a literal`
        )
      }
      return what
    })
}

const EMPTIES = SOURCES.flatMap(emptiesIn)
const PANELS = [...new Set(SOURCES.flatMap(panelsIn))]

/* ------------------------------------------------ status-driven states */

/**
 * A component that compares a prop's `status` with a word draws a state of
 * its own for it — the audit log's `loading`, a form's `saving`, an
 * address `sending`, a link `expired` — so the gallery has to set the prop
 * to that word. Every word counts, not a list of the ones that mean loading
 * or failure: a new `"pending"` or `"denied"` is a state the gallery has
 * not shown until a specimen sets it.
 */

/** A state a component draws when one of its props has this `status`. */
type StatusPattern = {
  where: string
  component: Component
  prop: string
  status: string
}

function unwrap(node: ts.Expression): ts.Expression {
  let at = node
  while (
    ts.isParenthesizedExpression(at) ||
    ts.isAsExpression(at) ||
    ts.isSatisfiesExpression(at) ||
    ts.isNonNullExpression(at) ||
    ts.isTypeAssertionExpression(at)
  ) {
    at = at.expression
  }
  return at
}

function textOfName(
  name: ts.PropertyName | ts.BindingName | undefined
): string | null {
  if (!name) return null
  return ts.isIdentifier(name) ||
    ts.isStringLiteral(name) ||
    ts.isNumericLiteral(name) ||
    ts.isNoSubstitutionTemplateLiteral(name)
    ? name.text
    : null
}

function fileOf(node: ts.Node): string {
  const source = node.getSourceFile()
  return pathOf.get(source) ?? source.fileName
}

function whereOf(node: ts.Node): string {
  const { line } = node
    .getSourceFile()
    .getLineAndCharacterOfPosition(node.getStart())
  return `${nameOf(fileOf(node))}:${line + 1}`
}

/** The declaration in `name` that binds `text`: a parameter, a variable or a destructured element. */
function bindingIn(name: ts.BindingName, text: string): ts.Node | null {
  if (ts.isIdentifier(name)) return name.text === text ? name.parent : null
  for (const element of name.elements) {
    if (ts.isOmittedExpression(element)) continue
    if (ts.isIdentifier(element.name)) {
      if (element.name.text === text) return element
    } else {
      const nested = bindingIn(element.name, text)
      if (nested) return nested
    }
  }
  return null
}

/** The exported `const` of `module` named `name`. */
function exportedVariable(module: string, name: string): ts.Node | null {
  for (const statement of parse(module).statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      const found = bindingIn(declaration.name, name)
      if (found) return found
    }
  }
  return null
}

/**
 * Where `identifier` is declared, found by scope rather than by a type
 * checker: a parameter (or a destructured one) of a function around it, a
 * variable of a block around it or, imported, the module's exported `const`.
 */
function declarationOf(identifier: ts.Identifier): ts.Node | null {
  const { text } = identifier
  for (let scope = identifier.parent; scope; scope = scope.parent) {
    if (ts.isFunctionLike(scope)) {
      for (const parameter of scope.parameters) {
        const found = bindingIn(parameter.name, text)
        if (found) return found
      }
    }
    if (ts.isBlock(scope) || ts.isSourceFile(scope)) {
      for (const statement of scope.statements) {
        if (!ts.isVariableStatement(statement)) continue
        for (const declaration of statement.declarationList.declarations) {
          const found = bindingIn(declaration.name, text)
          if (found) return found
        }
      }
    }
  }
  const imported = bindingsOf(fileOf(identifier)).get(text)
  return imported && imported.name !== "default"
    ? exportedVariable(imported.module, imported.name)
    : null
}

/** The array methods whose callback takes each element in turn. */
const ITERATORS = new Set(["map", "flatMap", "forEach", "filter"])

/**
 * The values `node` can take, as far as the source says: literals, through
 * the constants, the destructuring, the `.map` callbacks and the `?:` that
 * carry them. A call or a state says nothing, so what it would carry is not
 * seen: a specimen's status is written where the test can read it.
 */
function possibleValues(
  node: ts.Expression,
  visiting: Set<ts.Node> = new Set()
): ts.Expression[] {
  const expression = unwrap(node)
  if (visiting.has(expression)) return []
  visiting.add(expression)
  try {
    if (ts.isConditionalExpression(expression)) {
      return [
        ...possibleValues(expression.whenTrue, visiting),
        ...possibleValues(expression.whenFalse, visiting),
      ]
    }
    if (ts.isIdentifier(expression)) {
      const declaration = declarationOf(expression)
      return declaration ? declaredValues(declaration, visiting) : []
    }
    if (ts.isPropertyAccessExpression(expression)) {
      return possibleValues(expression.expression, visiting).flatMap((value) =>
        propertyValues(value, expression.name.text, visiting)
      )
    }
    if (ts.isElementAccessExpression(expression)) {
      return possibleValues(expression.expression, visiting).flatMap((value) =>
        entriesOf(value, visiting)
      )
    }
    if (
      ts.isCallExpression(expression) &&
      ts.isPropertyAccessExpression(expression.expression) &&
      ["filter", "slice", "toSorted", "toReversed"].includes(
        expression.expression.name.text
      )
    ) {
      return possibleValues(expression.expression.expression, visiting)
    }
    return [expression]
  } finally {
    visiting.delete(expression)
  }
}

/** Each element of an array, or each entry of a record. */
function entriesOf(
  value: ts.Expression,
  visiting: Set<ts.Node>
): ts.Expression[] {
  if (ts.isArrayLiteralExpression(value)) {
    return value.elements.flatMap((element) =>
      ts.isSpreadElement(element)
        ? possibleValues(element.expression, visiting).flatMap((spread) =>
            entriesOf(spread, visiting)
          )
        : possibleValues(element, visiting)
    )
  }
  if (ts.isObjectLiteralExpression(value)) {
    return value.properties.flatMap((property) =>
      ts.isPropertyAssignment(property)
        ? possibleValues(property.initializer, visiting)
        : []
    )
  }
  return []
}

function propertyValues(
  value: ts.Expression,
  key: string,
  visiting: Set<ts.Node>
): ts.Expression[] {
  if (!ts.isObjectLiteralExpression(value)) return []
  return value.properties.flatMap((property) => {
    if (ts.isPropertyAssignment(property)) {
      return textOfName(property.name) === key
        ? possibleValues(property.initializer, visiting)
        : []
    }
    if (ts.isShorthandPropertyAssignment(property)) {
      return property.name.text === key
        ? possibleValues(property.name, visiting)
        : []
    }
    if (ts.isSpreadAssignment(property)) {
      return possibleValues(property.expression, visiting).flatMap((spread) =>
        propertyValues(spread, key, visiting)
      )
    }
    return []
  })
}

function declaredValues(
  declaration: ts.Node,
  visiting: Set<ts.Node>
): ts.Expression[] {
  if (ts.isVariableDeclaration(declaration)) {
    return declaration.initializer
      ? possibleValues(declaration.initializer, visiting)
      : []
  }
  if (ts.isBindingElement(declaration)) {
    const pattern = declaration.parent
    const whole = declaredValues(pattern.parent, visiting)
    if (ts.isArrayBindingPattern(pattern)) {
      return whole.flatMap((value) => entriesOf(value, visiting))
    }
    const key = textOfName(declaration.propertyName ?? declaration.name)
    return key === null
      ? []
      : whole.flatMap((value) => propertyValues(value, key, visiting))
  }
  if (ts.isParameter(declaration)) {
    // An element of the list a callback maps over: `LIST.map((item) => …)`.
    const callback = declaration.parent
    const call = callback.parent
    if (
      (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) &&
      callback.parameters[0] === declaration &&
      call &&
      ts.isCallExpression(call) &&
      call.arguments[0] === callback &&
      ts.isPropertyAccessExpression(call.expression) &&
      ITERATORS.has(call.expression.name.text)
    ) {
      return possibleValues(call.expression.expression, visiting).flatMap(
        (list) => entriesOf(list, visiting)
      )
    }
  }
  return []
}

/**
 * Every `status` a prop's value can carry: the value itself when the prop is
 * a bare `status`, and every `status` inside it at any depth otherwise — a
 * record of results by address included.
 */
function statusesOf(node: ts.Expression): Set<string> {
  const found = new Set<string>()
  const seen = new Set<ts.Node>()
  const add = (expression: ts.Expression) => {
    for (const value of possibleValues(expression)) {
      if (ts.isStringLiteralLike(value)) found.add(value.text)
    }
  }
  const visit = (expression: ts.Expression, depth: number) => {
    for (const value of possibleValues(expression)) {
      if (seen.has(value) || depth > 6) continue
      seen.add(value)
      if (ts.isArrayLiteralExpression(value)) {
        for (const element of value.elements) visit(element, depth + 1)
      }
      if (!ts.isObjectLiteralExpression(value)) continue
      for (const property of value.properties) {
        if (ts.isPropertyAssignment(property)) {
          if (textOfName(property.name) === "status") add(property.initializer)
          else visit(property.initializer, depth + 1)
        } else if (ts.isShorthandPropertyAssignment(property)) {
          if (property.name.text === "status") add(property.name)
          else visit(property.name, depth + 1)
        } else if (ts.isSpreadAssignment(property)) {
          visit(property.expression, depth + 1)
        }
      }
    }
  }
  add(node)
  visit(node, 0)
  return found
}

/** A component function: its name, and how its module exports it. */
type Owner = {
  fn: ts.SignatureDeclaration
  name: string
  exported: boolean
  isDefault: boolean
}

function modifiersOf(node: ts.Node): readonly ts.ModifierLike[] {
  return ts.canHaveModifiers(node) ? (ts.getModifiers(node) ?? []) : []
}

function ownerFrom(
  fn: ts.SignatureDeclaration,
  name: string,
  statement: ts.Node
): Owner {
  const kinds = modifiersOf(statement).map((modifier) => modifier.kind)
  const source = statement.getSourceFile()
  const exportedLater = source.statements.some(
    (other) =>
      (ts.isExportAssignment(other) &&
        ts.isIdentifier(other.expression) &&
        other.expression.text === name) ||
      (ts.isExportDeclaration(other) &&
        !other.moduleSpecifier &&
        other.exportClause &&
        ts.isNamedExports(other.exportClause) &&
        other.exportClause.elements.some(
          (element) => (element.propertyName ?? element.name).text === name
        ))
  )
  const isDefault =
    kinds.includes(ts.SyntaxKind.DefaultKeyword) ||
    source.statements.some(
      (other) =>
        ts.isExportAssignment(other) &&
        ts.isIdentifier(other.expression) &&
        other.expression.text === name
    )
  return {
    fn,
    name,
    exported: kinds.includes(ts.SyntaxKind.ExportKeyword) || exportedLater,
    isDefault,
  }
}

/** The component (a capitalised function) `node` is drawn by. */
function ownerOf(node: ts.Node): Owner | null {
  for (let at = node.parent; at; at = at.parent) {
    if (
      ts.isFunctionDeclaration(at) &&
      at.name &&
      /^[A-Z]/.test(at.name.text)
    ) {
      return ownerFrom(at, at.name.text, at)
    }
    if (
      (ts.isArrowFunction(at) || ts.isFunctionExpression(at)) &&
      ts.isVariableDeclaration(at.parent) &&
      ts.isIdentifier(at.parent.name) &&
      /^[A-Z]/.test(at.parent.name.text)
    ) {
      return ownerFrom(at, at.parent.name.text, at.parent.parent.parent)
    }
  }
  return null
}

/** How the gallery and the app's other modules name an owner. */
function componentsOf(file: string, owner: Owner): Component[] {
  return [
    { module: file, name: owner.name },
    ...(owner.isDefault ? [{ module: file, name: "default" }] : []),
  ]
}

/** The prop of `owner` that `subject` reads, or null when it reads its own state. */
function propRead(subject: ts.Expression, owner: Owner): string | null {
  let at = unwrap(subject)
  let first: string | null = null
  while (
    ts.isPropertyAccessExpression(at) ||
    ts.isElementAccessExpression(at)
  ) {
    first = ts.isPropertyAccessExpression(at) ? at.name.text : null
    at = unwrap(at.expression)
  }
  const parameter = owner.fn.parameters[0]
  if (!ts.isIdentifier(at) || !parameter) return null
  const declaration = declarationOf(at)
  if (declaration === parameter) return first
  return declaration &&
    ts.isBindingElement(declaration) &&
    declaration.parent.parent === parameter
    ? textOfName(declaration.propertyName ?? declaration.name)
    : null
}

/**
 * The exported components, and their props, that `subject` reads from:
 * through each component of the same file that passes the prop on, as a
 * list's rows take the list's own `state`.
 */
function exportedProps(
  subject: ts.Expression,
  depth = 0
): { component: Component; prop: string }[] {
  const owner = ownerOf(subject)
  if (!owner || depth > 8) return []
  const prop = propRead(subject, owner)
  if (prop === null) return []
  const file = fileOf(subject)
  if (owner.exported) {
    return [
      {
        component: {
          module: file,
          name: owner.isDefault ? "default" : owner.name,
        },
        prop,
      },
    ]
  }
  return usesIn(file)
    .filter((use) => use.tag === owner.name)
    .flatMap((use) => {
      const attribute = use.node.attributes.properties.find(
        (property): property is ts.JsxAttribute =>
          ts.isJsxAttribute(property) && property.name.getText() === prop
      )
      const passed =
        attribute?.initializer && ts.isJsxExpression(attribute.initializer)
          ? attribute.initializer.expression
          : undefined
      return passed ? exportedProps(passed, depth + 1) : []
    })
}

/** What a comparison against a status leaves drawn when it holds. */
function guardedBy(comparison: ts.BinaryExpression): ts.Node[] {
  const holds = [
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken,
  ].includes(comparison.operatorToken.kind)
  let node: ts.Node = comparison
  while (ts.isParenthesizedExpression(node.parent)) node = node.parent
  const { parent } = node
  if (ts.isConditionalExpression(parent) && parent.condition === node) {
    return [holds ? parent.whenTrue : parent.whenFalse]
  }
  if (
    ts.isBinaryExpression(parent) &&
    parent.left === node &&
    parent.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  ) {
    return holds ? [parent.right] : []
  }
  if (ts.isIfStatement(parent) && parent.expression === node) {
    if (holds) return [parent.thenStatement]
    if (parent.elseStatement) return [parent.elseStatement]
    // `if (x.status !== "loading") return …`: the rest of the block.
    const block = parent.parent
    return ts.isBlock(block) || ts.isSourceFile(block)
      ? block.statements.slice(block.statements.indexOf(parent) + 1)
      : []
  }
  return []
}

/** The subject whose `status` `node` reads: `x` of `x.status`, or a bare `status`. */
function statusSubject(node: ts.Expression): ts.Expression | null {
  const expression = unwrap(node)
  if (
    ts.isPropertyAccessExpression(expression) &&
    expression.name.text === "status"
  ) {
    return expression.expression
  }
  return ts.isIdentifier(expression) && expression.text === "status"
    ? expression
    : null
}

type StatusBranch = { pattern: StatusPattern; region: readonly ts.Node[] }

const branchesCache = new Map<string, StatusBranch[]>()

/**
 * Each state `file` draws from a prop's `status` — an `===` or `!==`
 * against a word, or a `case` of a `switch` on it — with the exported
 * component whose prop it is and what the branch draws.
 */
function statusBranchesIn(file: string): StatusBranch[] {
  let branches = branchesCache.get(file)
  if (branches) return branches
  const found: StatusBranch[] = []
  const record = (
    at: ts.Node,
    subject: ts.Expression,
    status: string,
    region: readonly ts.Node[]
  ) => {
    for (const { component, prop } of exportedProps(subject)) {
      found.push({
        pattern: { where: whereOf(at), component, prop, status },
        region,
      })
    }
  }
  const visit = (node: ts.Node) => {
    if (
      ts.isBinaryExpression(node) &&
      [
        ts.SyntaxKind.EqualsEqualsEqualsToken,
        ts.SyntaxKind.EqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsEqualsToken,
        ts.SyntaxKind.ExclamationEqualsToken,
      ].includes(node.operatorToken.kind)
    ) {
      for (const [side, other] of [
        [node.left, node.right],
        [node.right, node.left],
      ] as const) {
        const word = unwrap(other)
        const subject = statusSubject(side)
        if (subject && ts.isStringLiteralLike(word)) {
          record(node, subject, word.text, guardedBy(node))
        }
      }
    }
    if (ts.isSwitchStatement(node)) {
      const subject = statusSubject(node.expression)
      if (subject) {
        for (const clause of node.caseBlock.clauses) {
          const word = ts.isCaseClause(clause)
            ? unwrap(clause.expression)
            : null
          if (word && ts.isStringLiteralLike(word)) {
            record(clause, subject, word.text, [clause])
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(parse(file))
  branches = found
  branchesCache.set(file, branches)
  return branches
}

/** One pattern per component, prop and status, at the first place drawn. */
function distinctPatterns(branches: readonly StatusBranch[]): StatusPattern[] {
  const byKey = new Map<string, StatusPattern>()
  for (const { pattern } of branches) {
    const key = `${pattern.component.module}#${pattern.component.name}.${pattern.prop}=${pattern.status}`
    if (!byKey.has(key)) byKey.set(key, pattern)
  }
  return [...byKey.values()]
}

const STATUS_PATTERNS = distinctPatterns(SOURCES.flatMap(statusBranchesIn))

function describeStatus({ component, prop, status }: StatusPattern): string {
  const tag =
    component.name === "default" ? nameOf(component.module) : component.name
  return `<${tag} ${prop}={{ status: "${status}" }}>`
}

/** Each state drawn from a prop's `status` that no specimen sets the prop to. */
function missingStatuses(patterns: readonly StatusPattern[]): string[] {
  return patterns.flatMap((pattern) => {
    const shown = GALLERY_USES.some((use) => {
      if (!sameComponent(use.component, pattern.component)) return false
      const attribute = use.node.attributes.properties.find(
        (property): property is ts.JsxAttribute =>
          ts.isJsxAttribute(property) &&
          property.name.getText() === pattern.prop
      )
      const { initializer } = attribute ?? {}
      const value = !initializer
        ? undefined
        : ts.isJsxExpression(initializer)
          ? initializer.expression
          : initializer
      return value !== undefined && statusesOf(value).has(pattern.status)
    })
    return shown ? [] : [`${pattern.where}: ${describeStatus(pattern)}`]
  })
}

/* --------------------------------------------- failures handed in a prop */

/**
 * A prop that hands a view a failure to draw: `failure`, `error`,
 * `serverErrors`, a card's `renameFailure`, a form's `emailError`, a
 * dialog's `removeFailure` — not a callback (`onDismissFailure`).
 */
const isFailureProp = (name: string) =>
  /^(?:failure|error|errors|serverErrors|refusal)$|[a-z](?:Failure|Error|Errors|Refusal)$/.test(
    name
  ) && !/^on[A-Z]/.test(name)

/**
 * A failure a view draws from a prop: the prop, or a key of the object it
 * is handed (`actions.removeFailure`, `archive.failure`).
 */
type FailurePattern = {
  where: string
  component: Component
  path: readonly [string] | readonly [string, string]
}

/** Whether `expression`, as written, carries nothing to draw. */
function isNothing(expression: ts.Expression): boolean {
  const value = unwrap(expression)
  return (
    value.kind === ts.SyntaxKind.NullKeyword ||
    value.kind === ts.SyntaxKind.FalseKeyword ||
    ts.isVoidExpression(value) ||
    (ts.isIdentifier(value) && value.text === "undefined") ||
    (ts.isStringLiteralLike(value) && value.text === "") ||
    (ts.isObjectLiteralExpression(value) && value.properties.length === 0) ||
    (ts.isArrayLiteralExpression(value) && value.elements.length === 0)
  )
}

/**
 * Whether some value `expression` can take carries something to draw. A
 * state or a call the source cannot follow is taken to carry one: what a
 * specimen shows is written where the test can read it.
 */
function carries(expression: ts.Expression): boolean {
  if (isNothing(expression)) return false
  const values = possibleValues(expression)
  return values.length === 0 || values.some((value) => !isNothing(value))
}

/** The attribute `use` sets `name` with, as an expression. */
function attributeValue(use: Use, name: string): ts.Expression | undefined {
  const attribute = use.node.attributes.properties.find(
    (property): property is ts.JsxAttribute =>
      ts.isJsxAttribute(property) && property.name.getText() === name
  )
  const { initializer } = attribute ?? {}
  if (!attribute) return undefined
  if (!initializer) return ts.factory.createTrue()
  return ts.isJsxExpression(initializer)
    ? initializer.expression
    : (initializer as ts.Expression)
}

/**
 * The objects `expression` can be: its object literals, and those a helper
 * that builds one from overrides is called with, as the gallery's
 * `membersActions({ removeFailure: … })`.
 */
function objectsOf(expression: ts.Expression): ts.ObjectLiteralExpression[] {
  return possibleValues(expression).flatMap((value) => {
    if (ts.isObjectLiteralExpression(value)) return [value]
    if (ts.isCallExpression(value)) {
      return value.arguments.flatMap((argument) =>
        possibleValues(argument).filter(ts.isObjectLiteralExpression)
      )
    }
    return []
  })
}

/** The key's value in an object, as a property or a shorthand. */
function keyValues(
  object: ts.ObjectLiteralExpression,
  key: string
): ts.Expression[] {
  return object.properties.flatMap((property) => {
    if (ts.isPropertyAssignment(property)) {
      return textOfName(property.name) === key ? [property.initializer] : []
    }
    if (ts.isShorthandPropertyAssignment(property)) {
      return property.name.text === key ? [property.name] : []
    }
    return []
  })
}

const failuresCache = new Map<string, FailurePattern[]>()

/** Whether `value` passes on a prop of the component it is written in. */
function passesOnAProp(value: ts.Expression): boolean {
  const owner = ownerOf(value)
  if (owner === null) return false
  const parameter = owner.fn.parameters[0]
  if (!parameter) return false
  /** Whether `node` is the owner's props, or bound from them. */
  const fromProps = (node: ts.Node | null, depth: number): boolean => {
    if (node === null || depth > 6) return false
    if (node === parameter) return true
    if (ts.isBindingElement(node)) {
      let pattern: ts.Node = node.parent
      while (ts.isBindingElement(pattern.parent))
        pattern = pattern.parent.parent
      const holder = pattern.parent
      if (holder === parameter) return true
      return ts.isVariableDeclaration(holder) && holder.initializer
        ? reads(holder.initializer, depth + 1)
        : false
    }
    return ts.isVariableDeclaration(node) && node.initializer
      ? reads(node.initializer, depth + 1)
      : false
  }
  /**
   * Whether what `expression` evaluates to can be the owner's props or part
   * of them: a name bound from them, a member of one, either side of a
   * `??` or `||`, the right of an `&&`, either branch of a `?:`. A call's
   * result is its own, whatever it is given.
   */
  const reads = (expression: ts.Expression, depth: number): boolean => {
    const node = unwrap(expression)
    if (ts.isIdentifier(node)) return fromProps(declarationOf(node), depth)
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node)
    ) {
      return reads(node.expression, depth)
    }
    if (ts.isConditionalExpression(node)) {
      return reads(node.whenTrue, depth) || reads(node.whenFalse, depth)
    }
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind
      if (operator === ts.SyntaxKind.AmpersandAmpersandToken) {
        return reads(node.right, depth)
      }
      return (
        [
          ts.SyntaxKind.BarBarToken,
          ts.SyntaxKind.QuestionQuestionToken,
        ].includes(operator) &&
        (reads(node.left, depth) || reads(node.right, depth))
      )
    }
    if (ts.isTemplateExpression(node)) {
      return node.templateSpans.some((span) => reads(span.expression, depth))
    }
    if (ts.isObjectLiteralExpression(node)) {
      // `{ ...serverErrors, ...clientErrors }`: a field's error, whichever.
      return node.properties.some((property) =>
        ts.isSpreadAssignment(property)
          ? reads(property.expression, depth)
          : ts.isPropertyAssignment(property)
            ? reads(property.initializer, depth)
            : ts.isShorthandPropertyAssignment(property) &&
              reads(property.name, depth)
      )
    }
    return false
  }
  return reads(value, 0)
}

/** Whether `module` exports a component named `name`. */
function isExported(module: string, name: string): boolean {
  return parse(module).statements.some((statement) => {
    const exported = modifiersOf(statement).some(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
    )
    if (ts.isFunctionDeclaration(statement)) {
      return exported && statement.name?.text === name
    }
    if (ts.isVariableStatement(statement)) {
      return (
        exported &&
        statement.declarationList.declarations.some(
          (declaration) => bindingIn(declaration.name, name) !== null
        )
      )
    }
    if (
      ts.isExportDeclaration(statement) &&
      !statement.moduleSpecifier &&
      statement.exportClause &&
      ts.isNamedExports(statement.exportClause)
    ) {
      return statement.exportClause.elements.some(
        (element) => (element.propertyName ?? element.name).text === name
      )
    }
    return false
  })
}

/**
 * Each failure `file` hands an exported view: an attribute named as one,
 * or such a key of the object an attribute is given, when the value can
 * carry something. A value that passes on a prop of the component around it
 * — `PanelError` handing `RoleRefusal` its `failure.refusal` — is that
 * component's failure, held where the app hands it over; and a panel's
 * failure is held by what it names, below.
 */
function failuresIn(file: string): FailurePattern[] {
  let found = failuresCache.get(file)
  if (found) return found
  found = usesIn(file).flatMap((use): FailurePattern[] => {
    if (
      !isAppModule(use.component.module) ||
      (use.component.name !== "default" &&
        !isExported(use.component.module, use.component.name)) ||
      PANEL_ERRORS.some((panel) => sameComponent(panel, use.component))
    ) {
      return []
    }
    return [...use.props.keys()].flatMap((name): FailurePattern[] => {
      const value = attributeValue(use, name)
      if (!value || passesOnAProp(value)) return []
      if (isFailureProp(name)) {
        return isNothing(value)
          ? []
          : [{ where: lineOf(use), component: use.component, path: [name] }]
      }
      return objectsOf(value).flatMap((object) =>
        object.properties.flatMap((property): FailurePattern[] => {
          const key =
            ts.isPropertyAssignment(property) ||
            ts.isShorthandPropertyAssignment(property)
              ? textOfName(property.name)
              : null
          if (key === null || !isFailureProp(key)) return []
          const given = keyValues(object, key)
          return given.every(isNothing)
            ? []
            : [
                {
                  where: lineOf(use),
                  component: use.component,
                  path: [name, key],
                },
              ]
        })
      )
    })
  })
  failuresCache.set(file, found)
  return found
}

/** One pattern per component and path, at the first place it is handed. */
function distinctFailures(
  patterns: readonly FailurePattern[]
): FailurePattern[] {
  const byKey = new Map<string, FailurePattern>()
  for (const pattern of patterns) {
    const key = `${pattern.component.module}#${pattern.component.name}.${pattern.path.join(".")}`
    if (!byKey.has(key)) byKey.set(key, pattern)
  }
  return [...byKey.values()]
}

const FAILURE_PATTERNS = distinctFailures(SOURCES.flatMap(failuresIn))

function describeFailure({ component, path }: FailurePattern): string {
  const tag =
    component.name === "default" ? nameOf(component.module) : component.name
  return path.length === 1
    ? `<${tag} ${path[0]}={…}>`
    : `<${tag} ${path[0]}={{ ${path[1]}: … }}>`
}

/** Each failure the app hands a view that no specimen of it sets. */
function missingFailures(patterns: readonly FailurePattern[]): string[] {
  return patterns.flatMap((pattern) => {
    const [prop, key] = pattern.path
    const shown = GALLERY_USES.some((use) => {
      if (!sameComponent(use.component, pattern.component)) return false
      const value = attributeValue(use, prop)
      if (!value) return false
      if (key === undefined) return carries(value)
      return objectsOf(value).some((object) =>
        keyValues(object, key).some(carries)
      )
    })
    return shown ? [] : [`${pattern.where}: ${describeFailure(pattern)}`]
  })
}

/* ------------------------------------- skeletons and alerts, accounted */

const SKELETON: Component = {
  module: join(UI_SRC, "components", "skeleton.tsx"),
  name: "Skeleton",
}

/** The components a boundary or a `Suspense` fallback renders, held above. */
const FALLBACK_COMPONENTS: readonly Component[] = [
  ...BOUNDARY_FILES.map(boundaryPattern),
  ...fallbackPatterns(),
].flatMap((pattern) => (typeof pattern === "string" ? [] : [pattern.component]))

const ALL_USES = SOURCES.flatMap(usesIn)

function inside(node: ts.Node, region: ts.Node): boolean {
  for (let at: ts.Node | undefined = node; at; at = at.parent) {
    if (at === region) return true
  }
  return false
}

/**
 * Whether a skeleton at `node` is one the checks above hold the gallery to:
 * drawn by a route boundary or a `Suspense` fallback, or under a status a
 * prop sets — in its own component or in one that renders it.
 */
function loadingAccounted(
  node: ts.Node,
  visiting = new Set<string>()
): boolean {
  const file = fileOf(node)
  if (BOUNDARY_FILES.includes(file)) return true
  const regions = statusBranchesIn(file).flatMap(({ region }) => region)
  if (regions.some((region) => inside(node, region))) return true
  const owner = ownerOf(node)
  if (!owner) return false
  const components = componentsOf(file, owner)
  const key = `${file}#${owner.name}`
  if (visiting.has(key)) return false
  visiting.add(key)
  if (
    FALLBACK_COMPONENTS.some((fallback) =>
      components.some((component) => sameComponent(fallback, component))
    )
  ) {
    return true
  }
  return ALL_USES.filter((use) =>
    components.some((component) => sameComponent(use.component, component))
  ).some((use) => loadingAccounted(use.node, visiting))
}

/** Each `Skeleton` a live module draws that no check above holds the gallery to. */
function unaccountedSkeletons(files: readonly string[]): string[] {
  return files.flatMap((file) =>
    usesIn(file)
      .filter(
        (use) =>
          sameComponent(use.component, SKELETON) && !loadingAccounted(use.node)
      )
      .map(
        (use) =>
          `${lineOf(use)}: a Skeleton outside a route boundary, a Suspense fallback and a status a prop sets, so the gallery cannot be checked for it`
      )
  )
}

/** Every element of `file` that is `role="alert"`. */
function alertsIn(file: string): ts.JsxOpeningLikeElement[] {
  const found: ts.JsxOpeningLikeElement[] = []
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.attributes.properties.some(
        (property) =>
          ts.isJsxAttribute(property) &&
          property.name.getText() === "role" &&
          property.initializer !== undefined &&
          ts.isStringLiteral(property.initializer) &&
          property.initializer.text === "alert"
      )
    ) {
      found.push(node)
    }
    ts.forEachChild(node, visit)
  }
  visit(parse(file))
  return found
}

/** Whether the gallery renders the component that draws `node`, or one that renders it. */
function galleryRenders(node: ts.Node, visiting = new Set<string>()): boolean {
  const owner = ownerOf(node)
  if (!owner) return false
  const file = fileOf(node)
  const components = componentsOf(file, owner)
  const key = `${file}#${owner.name}`
  if (visiting.has(key)) return false
  visiting.add(key)
  const renders = (use: Use) =>
    components.some((component) => sameComponent(use.component, component))
  return (
    GALLERY_USES.some(renders) ||
    ALL_USES.filter(renders).some((use) => galleryRenders(use.node, visiting))
  )
}

/** Each `role="alert"` a live module draws in a component the gallery never renders. */
function unrenderedAlerts(files: readonly string[]): string[] {
  return files.flatMap((file) =>
    alertsIn(file)
      .filter((alert) => !galleryRenders(alert))
      .map(
        (alert) =>
          `${whereOf(alert)}: a role="alert" in a component no specimen renders`
      )
  )
}

/** The gallery as a reviewer meets it. */
function renderGallery(): HTMLElement {
  return render(<Showcase />).container
}

function textOf(element: Element | null): string | null {
  return element?.textContent?.replace(/\s+/g, " ").trim() ?? null
}

/* ----------------------------------------------------------------- tests */

describe("the app's own patterns", () => {
  it("are found in the source, so the checks below are real", () => {
    const boundaries = BOUNDARY_FILES.map(nameOf)
    expect(boundaries).toEqual(
      expect.arrayContaining([
        "app/loading.tsx",
        "app/error.tsx",
        "app/not-found.tsx",
        "app/(app)/loading.tsx",
        "app/(app)/error.tsx",
        "app/(app)/not-found.tsx",
        "app/(app)/projects/loading.tsx",
        "app/(auth)/sign-in/error.tsx",
      ])
    )
    expect(fallbackPatterns().length).toBeGreaterThanOrEqual(2)
    // By the module that draws each, not its words, which the screens'
    // copy passes rewrite.
    expect(EMPTIES.map((empty) => empty.where.split(":")[0])).toEqual(
      expect.arrayContaining([
        "app/(app)/not-found.tsx",
        "components/no-workspace.tsx",
        "components/plan-feature-notice.tsx",
        "features/projects/components/project-list.tsx",
        "features/members/components/members-view.tsx",
        "features/account/components/sessions-list.tsx",
        "features/dashboard/components/recent-projects.tsx",
        "features/audit-log/components/audit-log-view.tsx",
      ])
    )
    expect(PANELS).toEqual(
      expect.arrayContaining([
        "Getting started",
        "Recent projects",
        "The audit log",
        "Your sessions",
      ])
    )
    expect(
      STATUS_PATTERNS.map(
        ({ component, prop, status }) =>
          `${nameOf(component.module)} ${component.name}.${prop}=${status}`
      )
    ).toEqual(
      expect.arrayContaining([
        "features/audit-log/components/audit-log-view.tsx AuditLogView.status=loading",
        "features/audit-log/components/audit-log-view.tsx AuditLogView.status=failed",
        "features/audit-log/components/audit-log-view.tsx AuditLogView.status=empty",
        "features/account/components/sessions-list.tsx SessionsList.state=loading",
        "features/account/components/sessions-list.tsx SessionsList.state=failed",
        "features/auth/components/verify-email-notice.tsx VerifyEmailNoticeView.resend=failed",
        "features/auth/components/verify-email-view.tsx VerifyEmailView.link=checking",
        "features/auth/components/verify-email-view.tsx VerifyEmailView.link=failed",
        "features/auth/components/verify-email-view.tsx VerifyEmailView.resend=failed",
        "features/members/components/invite-dialog.tsx InviteDialog.results=refused",
        "features/members/components/invite-dialog.tsx InviteDialog.results=sending",
        "features/auth/components/verify-email-notice.tsx VerifyEmailNoticeView.resend=sending",
        "features/auth/components/verify-email-view.tsx VerifyEmailView.link=no_token",
        "features/auth/components/verify-email-view.tsx VerifyEmailView.resend=signed_out",
        "features/auth/components/sign-in-form.tsx SignInForm.status=submitting",
        "features/account/components/profile-form.tsx ProfileForm.status=saving",
        "features/projects/components/new-project-dialog.tsx NewProjectDialog.status=creating",
        "features/legal/legal-page.tsx LegalPage.status=draft",
      ])
    )
    expect(
      FAILURE_PATTERNS.map(
        ({ component, path }) =>
          `${nameOf(component.module)} ${component.name}.${path.join(".")}`
      )
    ).toEqual(
      expect.arrayContaining([
        "features/auth/components/sign-up-form.tsx SignUpForm.failure",
        "features/auth/components/invite-landing-view.tsx InviteLandingView.failure",
        "features/account/components/preferences-form.tsx PreferencesForm.failure",
        "features/projects/components/project-settings-form.tsx ProjectSettingsForm.serverErrors",
        "features/projects/components/project-settings-form.tsx ProjectSettingsForm.failure",
        "features/dashboard/components/onboarding-card-view.tsx OnboardingCardView.renameFailure",
        "features/members/components/members-view.tsx MembersView.actions.removeFailure",
        "features/account/components/sessions-list.tsx SessionsList.state.failure",
      ])
    )
    const skeletons = SOURCES.flatMap((file) =>
      usesIn(file)
        .filter((use) => sameComponent(use.component, SKELETON))
        .map((use) => nameOf(use.file))
    )
    expect(skeletons).toEqual(
      expect.arrayContaining([
        "components/page-skeleton.tsx",
        "features/audit-log/components/audit-log-view.tsx",
      ])
    )
    expect(
      SOURCES.flatMap((file) =>
        alertsIn(file).map((alert) => nameOf(fileOf(alert)))
      )
    ).toEqual(
      expect.arrayContaining([
        "components/panel-error.tsx",
        "components/plan-limit-notice.tsx",
        "features/auth/components/verify-email-view.tsx",
        "features/dashboard/components/onboarding-card-view.tsx",
      ])
    )
  })

  it("would read each branch of a title's ?:, and leave a computed one to its component", () => {
    const probe = join(WEB, "components", "probe-empty.tsx")
    parse(
      probe,
      [
        'import { EmptyState } from "@acme/ui/components/empty-state"',
        "",
        "const TITLES = { plan: (name: string) => `Comes with ${name}` }",
        "",
        "export function ProbeEmpty({ filtered }: { filtered: boolean }) {",
        '  return <EmptyState title={filtered ? "Nothing matches" : "Nothing yet"} description={filtered ? "Clear the filters." : "Things appear here."} />',
        "}",
        "",
        "export function ProbeComputed({ name }: { name: string }) {",
        '  return <EmptyState title={TITLES.plan(name)} description="One sentence." />',
        "}",
      ].join("\n")
    )

    const empties = emptiesIn(probe)
    expect(
      empties.map(({ title, description }) => [title, description])
    ).toEqual([
      ["Nothing matches", "Clear the filters."],
      ["Nothing yet", "Things appear here."],
      [null, "One sentence."],
    ])
    // No specimen renders the component that works its title out.
    expect(galleryRenders(empties[2]!.node)).toBe(false)
  })

  it("would be caught without a specimen", () => {
    const reports: Pattern = {
      where: "app/(app)/reports/loading.tsx",
      component: {
        module: join(WEB, "components", "page-skeleton.tsx"),
        name: "PageSkeleton",
      },
      variant: { body: "chart" },
    }
    expect(missingFromGallery([reports])).toEqual([
      'app/(app)/reports/loading.tsx: <PageSkeleton body="chart">',
    ])
  })

  it("would be caught without a specimen when a prop hands a failure over", () => {
    // A view handed a failure, field errors and a dialog's refusal inside its
    // actions, each passed on to an alert of the same file; and the same view
    // handed nothing it can draw. None of it is in the gallery, and only what
    // the page hands the view is asked of it: the alert is handed the view's
    // own props.
    const probe = join(WEB, "components", "probe-form.tsx")
    parse(
      probe,
      [
        'import { useState } from "react"',
        "",
        "export function ProbeAlert({ failure }: { failure: string | null }) {",
        '  return failure ? <p role="alert">{failure}</p> : null',
        "}",
        "",
        "export function ProbeForm({ failure, serverErrors, actions, note }: { failure: string | null; serverErrors: Record<string, string>; actions: { removeFailure: string | null }; note: string }) {",
        "  const { removeFailure } = actions",
        "  return <form><ProbeAlert failure={failure} /><ProbeAlert failure={removeFailure} />{serverErrors.name}{note}</form>",
        "}",
        "",
        "export function ProbeFormPage() {",
        "  const [failure] = useState<string | null>(null)",
        "  const [errors] = useState({})",
        "  return (",
        "    <>",
        '      <ProbeForm failure={failure} serverErrors={errors} actions={{ removeFailure: failure }} note={failure ?? ""} />',
        '      <ProbeForm failure={null} serverErrors={{}} actions={{ removeFailure: null }} note="" />',
        "    </>",
        "  )",
        "}",
      ].join("\n")
    )

    expect(missingFailures(distinctFailures(failuresIn(probe)))).toEqual([
      "components/probe-form.tsx:17: <ProbeForm failure={…}>",
      "components/probe-form.tsx:17: <ProbeForm serverErrors={…}>",
      "components/probe-form.tsx:17: <ProbeForm actions={{ removeFailure: … }}>",
    ])
  })

  it("would be caught without a specimen when a prop's status draws them", () => {
    // A list built as the sessions list is: its rows in a component of their
    // own, fed the exported view's prop; and a skeleton and an alert that no
    // status, boundary or fallback accounts for. None of it is in the gallery.
    const probe = join(WEB, "components", "probe-feed.tsx")
    parse(
      probe,
      [
        'import { Skeleton } from "@acme/ui/components/skeleton"',
        "",
        "type Feed = { status: 'loading' | 'failed' | 'ready' }",
        "",
        "export function ProbeFeed({ feed }: { feed: Feed }) {",
        '  return <ul aria-busy={feed.status === "loading"}><ProbeRows feed={feed} /></ul>',
        "}",
        "",
        "function ProbeRows({ feed }: { feed: Feed }) {",
        '  if (feed.status === "loading") return <li><Skeleton /></li>',
        '  if (feed.status === "failed") return <li role="alert">The feed did not load</li>',
        "  return null",
        "}",
        "",
        "export function ProbeSpinner({ busy }: { busy: boolean }) {",
        "  return busy ? <Skeleton /> : null",
        "}",
      ].join("\n")
    )

    expect(missingStatuses(distinctPatterns(statusBranchesIn(probe)))).toEqual([
      'components/probe-feed.tsx:6: <ProbeFeed feed={{ status: "loading" }}>',
      'components/probe-feed.tsx:11: <ProbeFeed feed={{ status: "failed" }}>',
    ])
    expect(unaccountedSkeletons([probe])).toEqual([
      "components/probe-feed.tsx:16: a Skeleton outside a route boundary, a Suspense fallback and a status a prop sets, so the gallery cannot be checked for it",
    ])
    expect(unrenderedAlerts([probe])).toEqual([
      'components/probe-feed.tsx:11: a role="alert" in a component no specimen renders',
    ])
  })
})

describe("/design-system shows", () => {
  it("every route boundary's pattern: each loading.tsx, error.tsx and not-found.tsx", () => {
    expect(missingFromGallery(BOUNDARY_FILES.map(boundaryPattern))).toEqual([])
  })

  it("every skeleton a page streams a panel behind", () => {
    expect(missingFromGallery(fallbackPatterns())).toEqual([])
  })

  it("every empty state the app's screens can reach, by its title and sentence", () => {
    const container = renderGallery()
    const shown = Array.from(
      container.querySelectorAll('[data-slot="empty-state"]')
    ).map((empty) => ({
      title: textOf(empty.querySelector('[data-slot="empty-state-title"]')),
      description: textOf(
        empty.querySelector('[data-slot="empty-state-description"]')
      ),
    }))

    const missing = EMPTIES.flatMap((empty) => {
      if (empty.title === null) {
        return galleryRenders(empty.node)
          ? []
          : [
              `${empty.where}: an EmptyState whose title is worked out at run time, in a component no specimen renders`,
            ]
      }
      const found = shown.some(
        ({ title, description }) =>
          title === empty.title &&
          (empty.description === null || description === empty.description)
      )
      return found ? [] : [`${empty.where}: "${empty.title}"`]
    })
    expect(missing).toEqual([])
  })

  it("every state a component draws from a prop's status, with the prop set to it", () => {
    expect(missingStatuses(STATUS_PATTERNS)).toEqual([])
  })

  it("every failure the app hands a view, with a specimen of the view that sets it", () => {
    expect(missingFailures(FAILURE_PATTERNS)).toEqual([])
  })

  it("every skeleton the app draws, as a boundary's, a fallback's or a loading status's", () => {
    expect(unaccountedSkeletons(SOURCES)).toEqual([])
  })

  it('every failure announced with role="alert", in a component it renders', () => {
    expect(unrenderedAlerts(SOURCES)).toEqual([])
  })

  it("every panel's failure, by what it names", () => {
    const container = renderGallery()
    const shown = Array.from(
      container.querySelectorAll('[data-slot="panel-error"]')
    ).map(textOf)

    expect(
      PANELS.filter(
        (what) => !shown.some((text) => text?.includes(`${what} did not load`))
      )
    ).toEqual([])
  })

  it.each(["route-error", "panel-error"])(
    "a %s both failed, with a retry, and refused, naming the role with no retry",
    (slot) => {
      const container = renderGallery()
      const specimens = Array.from(
        container.querySelectorAll(`[data-slot="${slot}"]`)
      )
      const retries = (specimen: Element) =>
        Array.from(specimen.querySelectorAll("button")).some(
          (button) => textOf(button) === "Try again"
        )

      expect(
        specimens.some(
          (specimen) =>
            retries(specimen) &&
            !specimen.querySelector('[data-slot="role-refusal"]')
        ),
        "failed"
      ).toBe(true)
      expect(
        specimens.some(
          (specimen) =>
            !retries(specimen) &&
            // The API's sentence (`roleRefusal`): who can, and what the
            // reader is.
            /Only .+ can do this\. You're an? \w+\./.test(
              textOf(specimen.querySelector('[data-slot="role-refusal"]')) ?? ""
            )
        ),
        "refused"
      ).toBe(true)
    }
  )
})
