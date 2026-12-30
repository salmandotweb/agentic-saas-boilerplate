/**
 * The response headers every page carries (architecture 07 § Browser). The
 * API sets its own through helmet; these are the web server's.
 *
 * The Content-Security-Policy allows inline scripts and styles because the
 * App Router streams its payload in inline `<script>` tags and `next/font`
 * inlines its `@font-face`; a nonce-based policy would make every page
 * dynamic. What it still pins down: nothing but this origin runs a script
 * or is framed around the app, the browser talks to this origin and the
 * API's alone, and no plugin, `<base>` or cross-origin form post is allowed.
 * Avatars are any `https:` image the User links, so images are wide open.
 */
export type SecurityHeaderOptions = {
  /** The API origin browsers call directly (`NEXT_PUBLIC_API_URL`). */
  apiUrl: string
  /** Development adds `eval` (React Refresh) and the dev server's socket. */
  development: boolean
}

export function contentSecurityPolicy({
  apiUrl,
  development,
}: SecurityHeaderOptions): string {
  const api = new URL(apiUrl).origin
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${development ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' ${api}${development ? " ws:" : ""}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
    ...(development ? [] : ["upgrade-insecure-requests"]),
  ].join("; ")
}

export function securityHeaders(
  options: SecurityHeaderOptions
): { key: string; value: string }[] {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(options) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // For the browsers that predate `frame-ancestors`.
    { key: "X-Frame-Options", value: "DENY" },
    {
      key: "Permissions-Policy",
      value:
        "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
    },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    // HTTPS only once deployed; a local HTTP origin would pin nothing useful.
    ...(options.development
      ? []
      : [
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains",
          },
        ]),
  ]
}
