import type { MetadataRoute } from "next"
import { env } from "@/lib/env"
import { APP_ROUTES, AUTH_ROUTES } from "@/lib/routes"

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [
        ...Object.values(APP_ROUTES),
        ...Object.values(AUTH_ROUTES),
        "/design-system",
      ],
    },
    sitemap: new URL("/sitemap.xml", env.NEXT_PUBLIC_SITE_URL).href,
  }
}
