import { APP_NAME } from "@acme/shared/constants/app"

import { LEGAL_ROUTES } from "@/lib/routes"

/**
 * Whether a legal page's text is in effect. Each file under `content/legal`
 * exports one of these as `status`, and ships as `draft`: a draft shows a
 * notice, asks not to be indexed, and stays out of the sitemap, the footer
 * and the line on the auth cards, until its builder writes the text and
 * sets `published` (scope 09).
 */
export const LEGAL_STATUS = ["draft", "published"] as const

export type LegalStatus = (typeof LEGAL_STATUS)[number]

/**
 * The legal pages, in the order the footer lists them. A page is a row here
 * and its text in `content/legal/<id>.mdx`, which also says whether it is
 * still a draft and when it last changed (`documents.ts`).
 */
export const LEGAL_PAGES = [
  {
    id: "terms",
    path: LEGAL_ROUTES.terms,
    title: "Terms of Service",
    description: `What you and ${APP_NAME} agree to when you use the service.`,
    draftNotice: "These terms are a draft and are not in effect yet.",
  },
  {
    id: "privacy",
    path: LEGAL_ROUTES.privacy,
    title: "Privacy Policy",
    description: `What ${APP_NAME} collects, how it is used and the choices you have.`,
    draftNotice: "This privacy policy is a draft and is not in effect yet.",
  },
] as const

export type LegalPageRow = (typeof LEGAL_PAGES)[number]

export type LegalPageId = LegalPageRow["id"]

/**
 * A legal page as plain data: its name and its address. The server reads
 * which pages are published (`publishedLegalLinks` in `documents.ts`) and
 * hands the list down, so the footer and the auth cards name a page only
 * once its text is in effect, and never load the legal files themselves.
 */
export type LegalLink = { label: string; href: string }

export function legalLink(page: LegalPageRow): LegalLink {
  return { label: page.title, href: page.path }
}
