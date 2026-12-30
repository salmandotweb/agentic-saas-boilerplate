"use client"

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from "@acme/ui/components/card"
import { type ReactNode, useEffect, useRef } from "react"

type AuthCardProps = {
  title: string
  description?: ReactNode
  /** Marks the card as an async region while a request is in flight. */
  busy?: boolean
  children?: ReactNode
}

/**
 * The one card every Authentication page is: a heading, a sentence, and at
 * most one primary action. The `(auth)` layout owns the column around it.
 *
 * When the card changes under the reader — a link checked, a mail sent, a
 * dead link found — the control they pressed is usually gone, so the heading
 * takes the focus it held and a screen reader reads the new state.
 */
export function AuthCard({
  title,
  description,
  busy = false,
  children,
}: AuthCardProps) {
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    const active = document.activeElement
    if (!active || active === document.body) heading.current?.focus()
  }, [title])

  return (
    <Card aria-busy={busy}>
      <CardHeader>
        <h1 ref={heading} tabIndex={-1} className="type-h3 outline-none">
          {title}
        </h1>
        {description ? (
          <CardDescription className="type-body">{description}</CardDescription>
        ) : null}
      </CardHeader>
      {children ? (
        <CardContent className="flex flex-col gap-4">{children}</CardContent>
      ) : null}
    </Card>
  )
}
