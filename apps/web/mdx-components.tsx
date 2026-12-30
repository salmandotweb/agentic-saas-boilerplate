import type { MDXComponents } from "mdx/types"
import Link from "next/link"

import { DOCS_CODE_CLASS, DOCS_PRE_CLASS } from "@/features/docs/doc-code"

const components: MDXComponents = {
  h2: (props) => <h2 className="mt-10 mb-4 type-h3" {...props} />,
  h3: (props) => <h3 className="mt-6 mb-3 type-h4" {...props} />,
  p: (props) => (
    <p className="my-4 type-body text-muted-foreground" {...props} />
  ),
  ul: (props) => (
    <ul
      className="my-4 list-disc space-y-3 pl-5 type-body text-muted-foreground"
      {...props}
    />
  ),
  ol: (props) => (
    <ol
      className="my-4 list-decimal space-y-3 pl-5 type-body text-muted-foreground"
      {...props}
    />
  ),
  a: ({ href = "", ...props }) => (
    <Link
      href={href}
      className="rounded-sm text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
      {...props}
    />
  ),
  code: (props) => <code className={DOCS_CODE_CLASS} {...props} />,
  pre: (props) => <pre className={DOCS_PRE_CLASS} {...props} />,
  blockquote: (props) => (
    <blockquote className="my-5 border-l-2 border-primary pl-4" {...props} />
  ),
  strong: (props) => (
    <strong className="font-medium text-foreground" {...props} />
  ),
}

export function useMDXComponents(): MDXComponents {
  return components
}
