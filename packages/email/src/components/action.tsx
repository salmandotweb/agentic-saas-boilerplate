import type { CSSProperties } from "react"
import { Button, Link, Section, Text } from "react-email"

import { colors, fonts, radius } from "../theme.js"

interface ActionProps {
  /** The mail's one link. */
  href: string
  /** The button's label: what following the link does. */
  children: string
}

/**
 * The one thing a mail asks the reader to do: a button in the brand colour,
 * the only brand-coloured element a mail has, and under it the same link
 * written out for a client that will not show the button. The text part
 * carries the button as its label and the link; the written-out copy is left
 * out of it, so the link appears there once.
 */
export function Action({ href, children }: ActionProps) {
  return (
    <>
      <Section style={styles.section}>
        <Button href={href} style={styles.button}>
          {children}
        </Button>
      </Section>
      <Text style={styles.fallback} data-skip-in-text>
        If the button does not work, paste this link into your browser:{" "}
        <Link href={href} style={styles.link}>
          {href}
        </Link>
      </Text>
    </>
  )
}

const styles = {
  section: {
    margin: "24px 0 16px",
  },
  button: {
    backgroundColor: colors.brand,
    borderRadius: radius,
    color: colors.brandForeground,
    fontSize: "14px",
    fontWeight: 500,
    lineHeight: "20px",
    padding: "10px 18px",
  },
  fallback: {
    color: colors.muted,
    fontSize: "12px",
    lineHeight: "20px",
    margin: 0,
  },
  link: {
    color: colors.ink,
    fontFamily: fonts.mono,
    textDecorationLine: "underline",
    wordBreak: "break-all",
  },
} satisfies Record<string, CSSProperties>
