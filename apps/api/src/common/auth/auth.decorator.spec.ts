import { AUTH_MODE_KEY, Auth, type AuthMode } from "./auth.decorator.js"

/**
 * The credentials a route can accept, as a closed set: a browser session, no
 * credential at all, or a Workspace service token, which `AccessGuard` admits
 * only on a route that also declares its `@TokenScope()` (architecture 02).
 * A new mode is the change that has to answer for what it may reach, so it
 * joins this union here, and this test fails until it does.
 */
describe("AuthMode", () => {
  it("declares session, public and explicitly scoped machine access", () => {
    expectTypeOf<AuthMode>().toEqualTypeOf<"session" | "public" | "token">()
  })

  it("is what @Auth() records on a route", () => {
    class Routes {
      @Auth("session", "public")
      both() {}
    }
    expect(Reflect.getMetadata(AUTH_MODE_KEY, Routes.prototype.both)).toEqual([
      "session",
      "public",
    ] satisfies AuthMode[])
  })
})
