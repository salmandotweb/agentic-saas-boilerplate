import type { AccountSession } from "@acme/shared/schemas"

/**
 * The account's sessions as `GET /auth/sessions` sends them, for tests and
 * the gallery only (the fixture rule keeps them out of the product): this
 * browser, a work laptop and a phone, newest first.
 */
export const currentSessionFixture: AccountSession = {
  id: "sess_01k5w3j9q7zc2x8b4n6m0ptrva",
  current: true,
  ip: "203.0.113.7",
  user_agent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.6; rv:131.0) Gecko/20100101 Firefox/131.0",
  last_seen_at: "2026-09-23T08:40:00.000Z",
  created_at: "2026-09-22T17:05:00.000Z",
  expires_at: "2026-10-23T08:40:00.000Z",
}

export const otherSessionFixtures: readonly AccountSession[] = [
  {
    id: "sess_01k5vx2d8m4q6r0t2w4y6a8c0e",
    current: false,
    ip: "198.51.100.24",
    user_agent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36",
    last_seen_at: "2026-09-21T15:12:00.000Z",
    created_at: "2026-09-18T09:30:00.000Z",
    expires_at: "2026-10-21T15:12:00.000Z",
  },
  {
    id: "sess_01k5r7c3n5p7r9t1v3x5z7b9d1",
    current: false,
    ip: "2001:db8::4f",
    user_agent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    last_seen_at: "2026-09-12T07:48:00.000Z",
    created_at: "2026-09-02T19:20:00.000Z",
    expires_at: "2026-10-12T07:48:00.000Z",
  },
]

export const accountSessionFixtures: readonly AccountSession[] = [
  currentSessionFixture,
  ...otherSessionFixtures,
]
