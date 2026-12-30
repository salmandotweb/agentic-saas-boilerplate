import { env } from "@/lib/env"

/**
 * The app's own small helpers — the ones that are neither a class name nor a
 * formatted figure.
 *
 * `cn` is imported straight from `@acme/ui/lib/utils`, beside the tokens
 * it merges, and figures — money, durations, token counts, percentages — come
 * from `@acme/ui/lib/format`. Neither is re-exported here: one import
 * path each, or the copies drift and two screens disagree about what "2h 45m"
 * means.
 */

/** Canonical absolute URL, for metadata, emails and share links. */
export function absoluteUrl(path: string): string {
  return new URL(
    path.startsWith("/") ? path : `/${path}`,
    env.NEXT_PUBLIC_SITE_URL
  ).toString()
}

/**
 * Avatar fallback: at most two letters, taken from the first and last word
 * — leaving out an aside in brackets, as in "Alex Morgan (demo)", and any
 * punctuation a word starts with.
 */
export function initials(name: string): string {
  const wordsOf = (text: string) =>
    text
      .split(/\s+/)
      .map((word) => word.replace(/^[^\p{L}\p{N}]+/u, ""))
      .filter(Boolean)
  const main = wordsOf(name.replace(/\([^)]*\)|\[[^\]]*\]/g, " "))
  const words = main.length > 0 ? main : wordsOf(name)
  if (words.length === 0) return "?"
  const letter = (word: string | undefined) => [...(word ?? "")][0] ?? ""
  const first = letter(words[0])
  const last = words.length > 1 ? letter(words[words.length - 1]) : ""
  return (first + last).toUpperCase()
}
