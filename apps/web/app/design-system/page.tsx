import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { env } from "@/lib/env"

import { Showcase } from "./showcase"

export const metadata: Metadata = {
  title: "Design system",
  robots: { index: false, follow: false },
}

/**
 * The design-system gallery: outside every route group, so it has no shell
 * and needs no session, and a 404 in production, where it would only be a
 * page of sample data.
 */
export default function DesignSystemPage() {
  if (env.NODE_ENV === "production") notFound()
  return <Showcase />
}
