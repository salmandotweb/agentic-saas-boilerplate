import type { LegalPageId } from "./content"
import { legalDocument } from "./documents"
import { LegalPage } from "./legal-page"

/** The page at `/terms` or `/privacy`: the file's text in `LegalPage`. */
export function LegalDocumentPage({ id }: { id: LegalPageId }) {
  const { Content, title, status, lastUpdated, draftNotice } = legalDocument(id)
  return (
    <LegalPage
      title={title}
      status={status}
      lastUpdated={lastUpdated}
      draftNotice={draftNotice}
    >
      <Content />
    </LegalPage>
  )
}
