import { MarketingFrame } from "@/components/marketing-frame"
import { publishedLegalLinks } from "@/features/legal/documents"

/**
 * The public site. Every page in this group is static: no request-time APIs,
 * no session, no workspace scope. The footer links a legal page once its
 * file says it is published, which this reads at build.
 */
export default function MarketingLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <MarketingFrame legalLinks={publishedLegalLinks()}>
      {children}
    </MarketingFrame>
  )
}
