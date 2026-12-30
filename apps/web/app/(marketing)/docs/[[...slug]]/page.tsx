import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { DOC_PAGES } from "@/features/docs/content"
import { DocsContent } from "@/features/docs/docs-content"
import { DocsPage } from "@/features/docs/docs-page"
import { docsPath } from "@/lib/routes"

type Props = { params: Promise<{ slug?: string[] }> }

function findPage(slug: string[] = []) {
  return DOC_PAGES.find((page) => page.slug === slug.join("/")) ?? notFound()
}

export const dynamicParams = false

export function generateStaticParams() {
  return DOC_PAGES.map(({ slug }) => ({ slug: slug ? slug.split("/") : [] }))
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const page = findPage((await params).slug)
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: docsPath(page.slug) },
  }
}

export default async function Page({ params }: Props) {
  const page = findPage((await params).slug)
  return (
    <DocsPage page={page}>
      <DocsContent slug={page.slug} />
    </DocsPage>
  )
}
