"use client"

import { MarketingFooter } from "@/components/marketing-footer"
import { LegalConsent } from "@/features/auth/components/legal-consent"
import { LEGAL_PAGES, legalLink } from "@/features/legal/content"
import { LegalPage } from "@/features/legal/legal-page"

import { GallerySection, Specimen, SpecimenGrid } from "../gallery-kit"

const [TERMS, PRIVACY] = LEGAL_PAGES

/**
 * The published pages as plain data, which is all the footer and the auth
 * cards are ever handed: the server reads each file's status and a draft is
 * not in the list. Here both, then one, then none.
 */
const BOTH_PUBLISHED = LEGAL_PAGES.map(legalLink)
const ONE_PUBLISHED = [legalLink(PRIVACY)]

/** A stand-in for a legal page's own text, which is its file's to write. */
function SampleText() {
  return (
    <>
      <h2 className="mt-10 mb-4 type-h3">Accounts</h2>
      <p className="my-4 type-body text-muted-foreground">
        The page&apos;s text comes from its file under content/legal, in the
        same typography as the docs.
      </p>
    </>
  )
}

/**
 * The Terms of Service and the Privacy Policy (scope 09): a page while its
 * text is a draft, with the one notice that says so, and once published,
 * without it; then what a published page adds elsewhere, the line on the
 * auth cards and its link in the footer. The Auth pages section shows the
 * line inside the sign-up and sign-in cards.
 */
export function LegalSection() {
  return (
    <GallerySection
      id="legal"
      title="Legal pages"
      description="The Terms and the Privacy Policy share one article. A draft says so above its title and stays out of search, the footer and the auth cards; a published page shows only the day it last changed, and is linked from both."
    >
      <SpecimenGrid>
        <Specimen
          title="A draft"
          note="/terms as it ships: the notice, and the page is not indexed"
          className="p-0"
        >
          <LegalPage
            title={TERMS.title}
            status="draft"
            lastUpdated="2026-12-30"
            draftNotice={TERMS.draftNotice}
          >
            <SampleText />
          </LegalPage>
        </Specimen>
        <Specimen
          title="Published"
          note="/privacy once its file says published: no notice"
          className="p-0"
        >
          <LegalPage
            title={PRIVACY.title}
            status="published"
            lastUpdated="2026-12-30"
            draftNotice={PRIVACY.draftNotice}
          >
            <SampleText />
          </LegalPage>
        </Specimen>
      </SpecimenGrid>
      <SpecimenGrid>
        <Specimen
          title="The consent line, both published"
          note="On sign-up, and on sign-in beside a GitHub or Google button"
        >
          <LegalConsent links={BOTH_PUBLISHED} />
        </Specimen>
        <Specimen
          title="The consent line, one published"
          note="A draft is never named; with none published no line is drawn at all"
        >
          <LegalConsent links={ONE_PUBLISHED} />
        </Specimen>
      </SpecimenGrid>
      <Specimen
        title="The footer, both published"
        note="Each published page beside the copyright"
        className="p-0"
      >
        <MarketingFooter legalLinks={BOTH_PUBLISHED} />
      </Specimen>
      <Specimen
        title="The footer, none published"
        note="As it ships: no legal links, the copyright and support alone"
        className="p-0"
      >
        <MarketingFooter legalLinks={[]} />
      </Specimen>
    </GallerySection>
  )
}
