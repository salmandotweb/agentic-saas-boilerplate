import { RootNotFound } from "@/components/root-not-found"
import { publishedLegalLinks } from "@/features/legal/documents"

/**
 * An address no page matches: the public site's 404, with the site's header
 * and footer around it.
 */
export default function NotFound() {
  return <RootNotFound legalLinks={publishedLegalLinks()} />
}
