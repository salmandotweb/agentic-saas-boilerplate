import { APP_NAME, SUPPORT_EMAIL } from "@acme/shared/constants/app"
import type { CSSProperties, ReactNode } from "react"
import {
  Body,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Link,
  Preview,
  Text,
} from "react-email"

import { colors, fonts, radius } from "../theme.js"

interface LayoutProps {
  /** The inbox's line after the subject; never shown in the mail itself. */
  preview: string
  /** The mail's one heading: what it is about, in a few words. */
  heading: string
  children: ReactNode
}

/**
 * The frame every mail shares: the product's name, one heading, the body
 * and a footer, on a white card with a neutral edge. The name above the
 * heading is left out of the text part, which starts at the heading. The
 * footer is where a reader with a question goes: the support address, never
 * a slogan.
 */
export function Layout({ preview, heading, children }: LayoutProps) {
  return (
    <Html lang="en" dir="ltr">
      <Head />
      <Preview>{preview}</Preview>
      <Body style={styles.body}>
        <Container style={styles.card}>
          <Text style={styles.wordmark} data-skip-in-text>
            {APP_NAME}
          </Text>
          <Heading as="h1" style={styles.heading}>
            {heading}
          </Heading>
          {children}
          <Hr style={styles.rule} />
          <Text style={styles.footer}>
            {`${APP_NAME} · Questions? Write to `}
            <Link href={`mailto:${SUPPORT_EMAIL}`} style={styles.footerLink}>
              {SUPPORT_EMAIL}
            </Link>
          </Text>
        </Container>
      </Body>
    </Html>
  )
}

/** A paragraph of the mail's body. */
export function Paragraph({ children }: { children: ReactNode }) {
  return <Text style={styles.paragraph}>{children}</Text>
}

/** The quieter line under the action: an expiry, or what to do if the mail was not expected. */
export function Note({ children }: { children: ReactNode }) {
  return <Text style={styles.note}>{children}</Text>
}

const styles = {
  body: {
    backgroundColor: colors.canvas,
    color: colors.ink,
    fontFamily: fonts.sans,
    margin: 0,
    padding: "32px 0",
  },
  card: {
    backgroundColor: colors.surface,
    border: `1px solid ${colors.border}`,
    borderRadius: radius,
    maxWidth: "560px",
    padding: "32px",
  },
  wordmark: {
    color: colors.ink,
    fontSize: "15px",
    fontWeight: 600,
    lineHeight: "24px",
    margin: 0,
  },
  heading: {
    color: colors.ink,
    fontSize: "22px",
    fontWeight: 500,
    lineHeight: "30px",
    margin: "24px 0 0",
  },
  paragraph: {
    color: colors.ink,
    fontSize: "14px",
    lineHeight: "24px",
    margin: "16px 0",
  },
  note: {
    color: colors.muted,
    fontSize: "13px",
    lineHeight: "20px",
    margin: "16px 0 0",
  },
  rule: {
    border: "none",
    borderTop: `1px solid ${colors.border}`,
    margin: "32px 0 16px",
  },
  footer: {
    color: colors.muted,
    fontSize: "12px",
    lineHeight: "20px",
    margin: 0,
  },
  footerLink: {
    color: colors.muted,
    textDecorationLine: "underline",
  },
} satisfies Record<string, CSSProperties>
