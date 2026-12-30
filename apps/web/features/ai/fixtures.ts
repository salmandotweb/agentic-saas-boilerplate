import type { AiGeneration } from "@acme/shared"
import type { PlanLimitReached } from "@acme/shared/types/problem"

import { ADA_WORKSPACE_ID, sessionFixture } from "@/features/auth/fixtures"

/**
 * FIXTURES — sample data only: the input of the AI views' tests and of the
 * `/design-system` gallery. Nothing the app renders for a signed-in Member
 * comes from here (architecture 05 § Feature folders).
 *
 * Shaped exactly as `GET /workspaces/:workspaceId/ai-generations` sends
 * them, newest first, one in each state.
 */

const base = {
  workspace_id: ADA_WORKSPACE_ID,
  created_by: sessionFixture.user.id,
  failure: null,
  output: null,
  input_tokens: null,
  output_tokens: null,
  completed_at: null,
} satisfies Partial<AiGeneration>

export const queuedGenerationFixture: AiGeneration = {
  ...base,
  id: "gen_01j9xk3m4np6q7r8s9t0v1w2x6",
  model: "openai:gpt-6.2-sol",
  prompt: "List three questions to ask in a design review.",
  state: "queued",
  created_at: "2026-09-21T08:12:00.000Z",
}

export const runningGenerationFixture: AiGeneration = {
  ...base,
  id: "gen_01j9xk3m4np6q7r8s9t0v1w2x5",
  model: "anthropic:claude-sonnet-5-6",
  prompt: "Summarise this week's release notes for customers.",
  state: "running",
  created_at: "2026-09-21T08:10:00.000Z",
}

export const succeededGenerationFixture: AiGeneration = {
  ...base,
  id: "gen_01j9xk3m4np6q7r8s9t0v1w2x4",
  model: "anthropic:claude-opus-5-6",
  prompt: "Draft a two-line welcome for new members of the design team.",
  output:
    "Welcome to the design team!\nYour first week starts with a tour of the component library.",
  state: "succeeded",
  input_tokens: 1_240,
  output_tokens: 38,
  created_at: "2026-09-21T08:05:00.000Z",
  completed_at: "2026-09-21T08:05:04.000Z",
}

export const failedGenerationFixture: AiGeneration = {
  ...base,
  id: "gen_01j9xk3m4np6q7r8s9t0v1w2x3",
  model: "anthropic:claude-haiku-5-5",
  prompt: "Rewrite our pricing page intro in a friendlier tone.",
  state: "failed",
  failure:
    "The model's provider is busy right now. Try again in a few minutes.",
  created_at: "2026-09-21T08:00:00.000Z",
  completed_at: "2026-09-21T08:02:10.000Z",
}

/** One of each state, newest first, as the list reads them. */
export const aiGenerationFixtures: readonly AiGeneration[] = [
  queuedGenerationFixture,
  runningGenerationFixture,
  succeededGenerationFixture,
  failedGenerationFixture,
]

/** `403 plan_limit_reached` on Free's monthly allowance, as `planLimitOf` reads it. */
export const generationLimitFixture: PlanLimitReached = {
  limit: { key: "generationsPerMonth", value: 50 },
  current: 50,
  upgrade_path: "pro",
}

/** The API's sentence for that refusal. */
export const generationLimitDetail =
  "The Free plan includes 50 AI generations a month, and this workspace has used 50 this month. Upgrade to Pro for more."
