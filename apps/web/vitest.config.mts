import { fileURLToPath } from "node:url"

import { compile } from "@mdx-js/mdx"
import react from "@vitejs/plugin-react"
import remarkGfm from "remark-gfm"
import { defineConfig } from "vitest/config"

/**
 * `next.config.ts` compiles an `.mdx` file with `@next/mdx`; Vitest has no
 * loader for one. This compiles it the same way, with GitHub Flavored
 * Markdown and the typography of `mdx-components.tsx`, so a test imports a
 * content file as the app does: its text as a component, and whatever it
 * exports beside it, such as a legal page's `status` (`content/legal`).
 *
 * `tsconfigPaths` resolves `@/` for a TypeScript importer only, so the alias
 * below says the same thing for the imports an `.mdx` file makes.
 */
const mdx = {
  name: "mdx",
  enforce: "pre" as const,
  async transform(source: string, id: string) {
    const [path = ""] = id.split("?")
    if (!path.endsWith(".mdx")) return null
    const compiled = await compile(
      { value: source, path },
      { remarkPlugins: [remarkGfm], providerImportSource: "@/mdx-components" }
    )
    return { code: String(compiled), map: null }
  },
}

export default defineConfig({
  plugins: [mdx, react()],
  resolve: {
    tsconfigPaths: true,
    alias: [
      {
        find: /^@\//,
        replacement: fileURLToPath(new URL("./", import.meta.url)),
      },
    ],
  },
  test: {
    environment: "jsdom",
    // A time on screen is in the browser's zone (scope 10), and CI runs in
    // UTC: pin it, so a date near midnight reads the same on every machine.
    env: { TZ: "UTC" },
    setupFiles: ["./vitest.setup.ts"],
    include: ["**/*.test.{ts,tsx}"],
    exclude: ["node_modules", ".next"],
  },
})
