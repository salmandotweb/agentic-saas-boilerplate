/// <reference types="mdx" />
// TypeScript 6 loads no `@types` package unless asked: this pulls in
// `@types/mdx`, which `content-modules.d.ts` builds on.
//
// The legal files are read on the server only: a page, a layout or the
// sitemap asks here and hands plain data down (`publishedLegalLinks`), so
// no browser bundle carries the text. The build refuses the other way.
//
// This module reads and nothing more, so a page that only needs to know
// what is published does not load the legal page's view with it; that is
// `LegalDocumentPage` in `document-page.tsx`.
import "server-only"

import type { MDXContent } from "mdx/types"
import type { Metadata } from "next"

import * as privacy from "@/content/legal/privacy.mdx"
import * as terms from "@/content/legal/terms.mdx"

import {
  LEGAL_PAGES,
  LEGAL_STATUS,
  legalLink,
  type LegalLink,
  type LegalPageId,
  type LegalPageRow,
  type LegalStatus,
} from "./content"

/** A legal page with what its file says: its text, its status and its date. */
export type LegalDocument = LegalPageRow & {
  status: LegalStatus
  /** The day the text last changed, `YYYY-MM-DD`. */
  lastUpdated: string
  Content: MDXContent
}

/** What a file under `content/legal` exports. */
type LegalFile = {
  default: MDXContent
  status: unknown
  lastUpdated: unknown
}

function isLegalStatus(value: unknown): value is LegalStatus {
  return (LEGAL_STATUS as readonly unknown[]).includes(value)
}

/** A real calendar day written `YYYY-MM-DD`: `2026-02-30` is not one. */
function isCalendarDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false
  }
  const day = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value)
}

/**
 * A legal page's row joined with its file, or an error naming the file. A
 * status that is neither word must not pass for either: a typo would publish
 * a draft or hide a published page, so it stops the build instead.
 */
export function readLegalDocument(
  id: LegalPageId,
  file: LegalFile
): LegalDocument {
  const page = LEGAL_PAGES.find((row) => row.id === id)
  const source = `content/legal/${id}.mdx`
  if (!page) throw new Error(`${source} is not a legal page`)
  if (!isLegalStatus(file.status)) {
    throw new Error(
      `${source}: status must be ${LEGAL_STATUS.map((word) => `"${word}"`).join(" or ")}, not ${JSON.stringify(file.status)}`
    )
  }
  if (!isCalendarDay(file.lastUpdated)) {
    throw new Error(
      `${source}: lastUpdated must be a day written YYYY-MM-DD, not ${JSON.stringify(file.lastUpdated)}`
    )
  }
  return {
    ...page,
    status: file.status,
    lastUpdated: file.lastUpdated,
    Content: file.default,
  }
}

/**
 * Every legal page, read once when this module loads. `satisfies` holds it
 * to `LEGAL_PAGES`: a page without a file here fails the typecheck.
 */
const documents = {
  terms: readLegalDocument("terms", terms),
  privacy: readLegalDocument("privacy", privacy),
} satisfies Record<LegalPageId, LegalDocument>

export function legalDocument(id: LegalPageId): LegalDocument {
  return documents[id]
}

/** The legal pages whose text is in effect, in `LEGAL_PAGES` order. */
function publishedDocuments(): LegalDocument[] {
  return LEGAL_PAGES.map((page) => documents[page.id]).filter(
    (page) => page.status === "published"
  )
}

/** The paths the sitemap lists: a legal page once published, never a draft. */
export function publishedLegalPaths(): string[] {
  return publishedDocuments().map((page) => page.path)
}

/**
 * The published legal pages as plain data, for what a visitor is shown
 * outside the pages themselves: the footer's legal links and the line on
 * the auth cards. A draft is in neither, so nothing links to an outline or
 * says someone agreed to one; with none published the list is empty and
 * both draw nothing.
 */
export function publishedLegalLinks(): LegalLink[] {
  return publishedDocuments().map(legalLink)
}

/**
 * A legal page's metadata. A draft asks search engines not to index it, the
 * way the auth pages do; a published page says nothing and is indexed.
 */
export function legalMetadata(id: LegalPageId): Metadata {
  const page = documents[id]
  return {
    title: page.title,
    description: page.description,
    alternates: { canonical: page.path },
    ...(page.status === "published"
      ? {}
      : { robots: { index: false, follow: false } }),
  }
}
