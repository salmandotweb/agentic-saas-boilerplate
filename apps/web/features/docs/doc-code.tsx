import { publicApiUrl } from "@/lib/api"

/** The docs' inline code style, the one `mdx-components.tsx` gives `code`. */
export const DOCS_CODE_CLASS =
  "rounded-sm bg-muted px-1 py-0.5 type-code break-words text-foreground"

/** The docs' code block style, the one `mdx-components.tsx` gives `pre`. */
export const DOCS_PRE_CLASS =
  "my-5 overflow-x-auto rounded-md border border-border bg-muted p-4 type-code"

/**
 * This deployment's API address in a sentence: `https://…/api/v1`. A fenced
 * block and a backtick span hold only literal text, and a placeholder such as
 * `$API_URL` leaves the reader to find the address out for themselves.
 */
export function ApiAddress() {
  return <code className={DOCS_CODE_CLASS}>{publicApiUrl()}</code>
}

/**
 * A `curl` call to one of this deployment's endpoints, ready to paste once
 * `$TOKEN` is set: `<CurlExample path="/workspaces/{workspaceId}/projects" />`.
 */
export function CurlExample({ path }: { path: string }) {
  return (
    <pre className={DOCS_PRE_CLASS}>
      <code className={DOCS_CODE_CLASS}>
        {`curl "${publicApiUrl(path)}" \\\n  -H "Authorization: Bearer $TOKEN"\n`}
      </code>
    </pre>
  )
}
