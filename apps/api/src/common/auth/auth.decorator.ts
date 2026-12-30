import { SetMetadata } from "@nestjs/common"

/**
 * How a route authenticates. `session` is the browser cookie; `public` is no
 * credential at all. `token` accepts a tenant-bound machine credential only
 * alongside an explicit TokenScope; it never becomes a named human actor.
 */
export type AuthMode = "session" | "public" | "token"

export const AUTH_MODE_KEY = "acme:auth-mode"

/**
 * Credentials the route accepts. Every handler must carry `@Auth(...)`, on
 * the method or on the controller — `RouteAuthCheck` fails the boot
 * otherwise, so "I forgot the guard" is a startup error rather than an open
 * endpoint.
 */
export const Auth = (...modes: [AuthMode, ...AuthMode[]]) =>
  SetMetadata(AUTH_MODE_KEY, modes)
