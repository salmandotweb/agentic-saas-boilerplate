/**
 * A legal page's file, `content/legal/<id>.mdx`: its text as a component, and
 * the two values it exports beside it. The typecheck never reads MDX, so both
 * are `unknown` here and `readLegalDocument` (`documents.ts`) checks them
 * when the page loads.
 */
declare module "@/content/legal/*.mdx" {
  import type { MDXContent } from "mdx/types"

  /** `"draft"` or `"published"`. */
  export const status: unknown
  /** The day the text last changed, `YYYY-MM-DD`. */
  export const lastUpdated: unknown
  const Content: MDXContent
  export default Content
}
