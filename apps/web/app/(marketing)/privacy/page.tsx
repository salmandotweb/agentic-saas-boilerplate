import type { Metadata } from "next"

import { LegalDocumentPage } from "@/features/legal/document-page"
import { legalMetadata } from "@/features/legal/documents"

/**
 * The Privacy Policy. Its text, whether it is still a draft and the day it
 * last changed are `content/legal/privacy.mdx`'s: edit that file, not this
 * one.
 */
export const metadata: Metadata = legalMetadata("privacy")

export default function PrivacyPage() {
  return <LegalDocumentPage id="privacy" />
}
