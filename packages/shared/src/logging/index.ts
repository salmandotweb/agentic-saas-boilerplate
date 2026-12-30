/**
 * `@acme/shared/logging`: helpers the API's pino transport and the web
 * app's server logger both use. Deliberately outside the package barrel so a
 * consumer opts in rather than pulling it into every bundle.
 */
export * from "./scrub-url.js"
