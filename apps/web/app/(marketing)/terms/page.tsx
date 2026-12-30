import type { Metadata } from "next"

import { LegalDocumentPage } from "@/features/legal/document-page"
import { legalMetadata } from "@/features/legal/documents"

/**
 * The Terms of Service. Its text, whether it is still a draft and the day it
 * last changed are `content/legal/terms.mdx`'s: edit that file, not this one.
 */
export const metadata: Metadata = legalMetadata("terms")

export default function TermsPage() {
  return <LegalDocumentPage id="terms" />
}
