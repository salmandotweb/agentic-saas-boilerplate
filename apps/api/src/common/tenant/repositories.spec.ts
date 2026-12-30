import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"

import ts from "typescript"

/**
 * Scope 10's "every repository reads `tenantDb()`, except architecture 02's
 * root-pool exceptions" (§ Invariants), over every repository in `src`: a
 * new one reads the scope's transaction, or it is named here with the reason
 * it does not. The lint rule in `eslint.config.js` refuses the root
 * `Database` and the pool anywhere else, so a repository cannot reach past
 * the scope another way. Nor is a transaction handed in: no repository
 * method takes one as a parameter but the few named below.
 */

const SRC = fileURLToPath(new URL("../../", import.meta.url))

/** The repositories that do not read `tenantDb()`, and why. */
const EXCEPTIONS: Readonly<Record<string, string>> = {
  "common/rate-limit/rate-limit-storage.repository.ts":
    "global pre-tenant request counters only (architecture 02 § Invariants)",
  "modules/auth/auth.repository.ts":
    "users, sessions, auth_tokens and login_attempts, on the root pool (architecture 02 § Invariants)",
  "modules/billing/billing-events.repository.ts":
    "billing webhooks, stored before any Workspace is known, and the worker's lookup of the Workspace an event concerns, on the root pool that billing_event_scope still binds (architecture 11)",
  "modules/maintenance/maintenance.repository.ts":
    "which Workspaces a scheduled clean-up has work in: two acme_private lookups that answer ids alone, read before any scope is open; it reads no table (architecture 02 § Invariants)",
}

/**
 * The repository methods that take a transaction from their caller, and why.
 * The auth repository is a root-pool exception whole (architecture 02 §
 * Invariants), and its methods write on the transaction they are handed —
 * listed one by one all the same, so a new one is named here or fails.
 */
const TRANSACTION_PARAMETERS: Readonly<Record<string, string>> = {
  "AuditRepository.insert":
    "the change's own transaction, which AuditService.record(tx, …) passes by design, so an event commits or rolls back with what it records (ADR-009)",
  "WorkspacesRepository.listOwnedBy":
    "account deletion's one root-pool transaction across the User's Workspaces (architecture 02 § Invariants)",
  "WorkspacesRepository.lockMembershipsOf":
    "account deletion's one root-pool transaction across the User's Workspaces (architecture 02 § Invariants)",
  "AuthRepository.insertUser":
    "sign-up's transaction, the scope inNewWorkspace opens, which also creates the User's home",
  "AuthRepository.findIdentity":
    "OAuth account linking reads the identity in its account transaction (architecture 02)",
  "AuthRepository.insertIdentity":
    "OAuth account linking and session issuance share one account transaction (architecture 02)",
  "AuthRepository.listIdentities":
    "Last sign-in method refusal reads identities while the account is locked (architecture 02)",
  "AuthRepository.lockOAuthAccount":
    "OAuth account and provider advisory locks serialize verified-email linking (architecture 02)",
  "AuthRepository.removeIdentity":
    "Unlinking shares the locked account transaction with its last-method check (architecture 02)",
  "AuthRepository.insertSession":
    "sign-up's scope, or sign-in's inAccountTransaction behind holdCredential; its own pool otherwise",
  "AuthRepository.evictSessionsBeyond":
    "the same transaction as the session it makes room for (architecture 02, maxSessionsPerUser)",
  "AuthRepository.insertAuthToken":
    "sign-up's scope, for the verify-email token; its own pool for a resend or a reset",
  "AuthRepository.upsertPreferences":
    "an invitation's accept, through PreferencesWriter, on its Workspace's scope; its own pool otherwise",
  "AuthRepository.holdCredential":
    "sign-in's inAccountTransaction, which holds the checked password hash while the session is issued (scope 01)",
  "AuthRepository.lockLiveUser":
    "account deletion's one root-pool transaction (architecture 02 § Invariants)",
  "AuthRepository.scrubUser":
    "account deletion's one root-pool transaction (architecture 02 § Invariants)",
  "(module).consumeToken":
    "auth.repository.ts's single-use UPDATE, inside the repository's own verify and reset transactions",
}

/** The database handle types a transaction travels as. */
const TRANSACTION_TYPES = /\b(?:TenantDb|Db|Database)\b/

/**
 * `Class.method` (or `(module).function`) for every method and declared
 * function in `source` with a parameter typed as a database handle — a
 * constructor's injected `root` and a callback's own parameters
 * (`fn: (tx: TenantDb) => …`) aside, since those are not handed in by a
 * caller of the method.
 */
function methodsTakingATransaction(path: string, source: string): string[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
  const taking: string[] = []
  const visit = (node: ts.Node, owner: string) => {
    if (ts.isClassDeclaration(node)) {
      const name = node.name?.text ?? "(anonymous)"
      node.members.forEach((member) => visit(member, name))
      return
    }
    if (
      (ts.isMethodDeclaration(node) || ts.isFunctionDeclaration(node)) &&
      node.name
    ) {
      const takes = node.parameters.some(
        (parameter) =>
          parameter.type !== undefined &&
          !ts.isFunctionTypeNode(parameter.type) &&
          TRANSACTION_TYPES.test(parameter.type.getText(file))
      )
      if (takes) taking.push(`${owner}.${node.name.getText(file)}`)
      return
    }
    ts.forEachChild(node, (child) => visit(child, owner))
  }
  visit(file, "(module)")
  return taking
}

function repositories(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return repositories(path)
    return entry.name.endsWith(".repository.ts") ? [path] : []
  })
}

const found = repositories(SRC).map((path) =>
  relative(SRC, path).replaceAll("\\", "/")
)

describe("every repository", () => {
  it("is found, the exceptions among them", () => {
    expect(found).toEqual(
      expect.arrayContaining([
        "modules/workspaces/workspaces.repository.ts",
        "modules/audit/audit.repository.ts",
        "common/idempotency/idempotency.repository.ts",
      ])
    )
    expect(
      Object.keys(EXCEPTIONS).filter((path) => !found.includes(path))
    ).toEqual([])
  })

  it.each(found.filter((path) => !(path in EXCEPTIONS)))(
    "%s reads the scope's transaction with tenantDb()",
    (path) => {
      const source = readFileSync(join(SRC, path), "utf8")
      expect(source).toMatch(
        /import \{[^}]*\btenantDb\b[^}]*\} from "[./]*(common\/)?tenant\/tenant\.storage\.js"/
      )
      expect(source).toMatch(/\btenantDb\(\)/)
    }
  )

  it("takes no transaction from its caller, but the audit log's insert, account deletion's reads and the auth repository's named methods", () => {
    // No repository method takes a `tx` from its caller, bar these — the
    // auth repository's included, each named with the transaction it is
    // handed.
    const taking = found
      .flatMap((path) =>
        methodsTakingATransaction(path, readFileSync(join(SRC, path), "utf8"))
      )
      .sort()
    expect(taking).toEqual(Object.keys(TRANSACTION_PARAMETERS).sort())
  })

  it("finds a method that takes a transaction when one appears", () => {
    expect(
      methodsTakingATransaction(
        "fixture.repository.ts",
        `export class FixtureRepository {
          private get db(): TenantDb { return tenantDb() }
          constructor(@InjectDatabase() private readonly root: Database) {}
          async insert(tx: TenantDb, row: Row): Promise<void> {}
          async lock(id: string, tx?: Db): Promise<void> {}
          async inScope<T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> {}
          async find(id: string): Promise<Row> {}
        }
        export function helper(db: Db, id: string) {}`
      )
    ).toEqual([
      "FixtureRepository.insert",
      "FixtureRepository.lock",
      "(module).helper",
    ])
  })
})
