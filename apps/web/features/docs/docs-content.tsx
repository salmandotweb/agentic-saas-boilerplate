/// <reference types="mdx" />
// TypeScript 6 loads no `@types` package unless asked: this pulls in
// `@types/mdx`'s `*.mdx` module declaration for the imports below.
import type { MDXContent } from "mdx/types"

import AiChat from "@/content/docs/concepts/ai-chat.mdx"
import AiGeneration from "@/content/docs/concepts/ai-generation.mdx"
import AuditLog from "@/content/docs/concepts/audit-log.mdx"
import Member from "@/content/docs/concepts/member.mdx"
import Plan from "@/content/docs/concepts/plan.mdx"
import Project from "@/content/docs/concepts/project.mdx"
import ServiceToken from "@/content/docs/concepts/service-token.mdx"
import Workspace from "@/content/docs/concepts/workspace.mdx"
import Quickstart from "@/content/docs/quickstart.mdx"
import UsingTheApi from "@/content/docs/using-the-api.mdx"

import { ApiReference } from "./api-reference"
import type { DocPage } from "./content"
import { DocsCards } from "./docs-page"

/** The pages drawn from code rather than written in MDX. */
type DrawnSlug = "" | "concepts" | "api"

/**
 * Every written page's MDX, by slug. `satisfies` holds it to `DOC_PAGES`
 * both ways: a page without a file, or a file without a page, fails the
 * typecheck.
 */
const articles = {
  quickstart: Quickstart,
  "concepts/workspace": Workspace,
  "concepts/plan": Plan,
  "concepts/member": Member,
  "concepts/project": Project,
  "concepts/ai-generation": AiGeneration,
  "concepts/ai-chat": AiChat,
  "concepts/audit-log": AuditLog,
  "concepts/service-token": ServiceToken,
  "using-the-api": UsingTheApi,
} satisfies Record<Exclude<DocPage["slug"], DrawnSlug>, MDXContent>

export function DocsContent({ slug }: { slug: DocPage["slug"] }) {
  if (!slug) return <DocsCards />
  if (slug === "concepts") return <DocsCards concepts />
  if (slug === "api") return <ApiReference />
  const Article = articles[slug]
  return <Article />
}
