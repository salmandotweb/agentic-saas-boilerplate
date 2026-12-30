/**
 * The local demo's fictional identities (`pnpm db:seed`): fixed ids, so a
 * second run finds the first, and `.invalid` addresses, which no mail can
 * ever reach. Never production credentials — the seed refuses production.
 */
export const demoSeedConfig = {
  workspaceId: "019f6180-0000-7000-8000-000000000001",
  workspaceName: "Acme Demo",
  workspaceSlug: "acme-demo",
  /**
   * On Pro, so every screen has something to show locally — the audit log
   * and service tokens included — without a subscription behind it.
   */
  plan: "pro",
  password: "Local-demo-2026!",
  /** The advisory lock two runs at once take turns on. */
  marker: "acme-demo-seed-v1",
  people: [
    {
      id: "019f6180-0000-7000-8000-000000000002",
      email: "demo-owner@acme.invalid",
      name: "Alex Morgan (demo)",
      role: "owner",
    },
    {
      id: "019f6180-0000-7000-8000-000000000003",
      email: "demo-member@acme.invalid",
      name: "Sam Rivera (demo)",
      role: "member",
    },
    {
      id: "019f6180-0000-7000-8000-000000000004",
      email: "demo-viewer@acme.invalid",
      name: "Taylor Chen (demo)",
      role: "viewer",
    },
  ],
  projects: [
    {
      name: "Website refresh",
      description: "A new home page and pricing page for the spring launch.",
    },
    {
      name: "Mobile app",
      description: "The first release of the companion app.",
    },
    {
      name: "Onboarding emails",
      description: "Finished: the welcome series is live.",
      archived: true,
    },
  ],
} as const
