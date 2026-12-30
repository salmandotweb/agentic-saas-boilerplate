import path from "node:path"
import createMDX from "@next/mdx"

import { API_BASE_PATH } from "@acme/shared/constants"
import type { NextConfig } from "next"

import { env } from "./lib/env"
import { securityHeaders } from "./lib/security-headers"

const nextConfig: NextConfig = {
  pageExtensions: ["ts", "tsx", "mdx"],
  // The design system is shipped as TypeScript source, so Next compiles it.
  transpilePackages: ["@acme/ui"],
  // Self-contained server bundle for the Dockerfile's `runner` stage.
  output: "standalone",
  // Development only: the default corner, bottom-left, covers the rail's
  // user menu; a toast passes through bottom-right and leaves.
  devIndicators: { position: "bottom-right" },
  outputFileTracingRoot: path.resolve(import.meta.dirname, "../.."),
  async rewrites() {
    // Same-origin proxy to the API when it is only reachable privately (one
    // public host in front of both services). The prefix is the one both apps
    // compile against, so it can never drift from the API's global prefix.
    return env.API_INTERNAL_URL
      ? [
          {
            source: `${API_BASE_PATH}/:path*`,
            destination: `${env.API_INTERNAL_URL.replace(/\/$/, "")}${API_BASE_PATH}/:path*`,
          },
        ]
      : []
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders({
          apiUrl: env.NEXT_PUBLIC_API_URL,
          development: env.NODE_ENV === "development",
        }),
      },
    ]
  },
}

// GitHub Flavored Markdown (tables, autolinks, strikethrough) in the docs'
// MDX. Turbopack takes a plugin by its name: a function cannot cross into
// Rust.
export default createMDX({
  options: { remarkPlugins: ["remark-gfm"] },
})(nextConfig)
