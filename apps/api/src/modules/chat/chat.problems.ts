import { ProblemException } from "../../common/problems/problem.exception.js"

/**
 * Chat's refusals that have a sentence of their own (scope 11): each is a
 * code the registry already has, with words the reader can act on.
 */
export const ChatProblems = {
  /** One reply at a time per conversation (ADR-014). */
  replyInProgress: (action: string) =>
    new ProblemException("invalid_state_transition", {
      detail: `A reply is still being written. Stop it or wait, then ${action}.`,
    }),
  notAReply: () =>
    new ProblemException("invalid_state_transition", {
      detail: "Only a reply can be stopped or tried again.",
    }),
  notRetryable: () =>
    new ProblemException("invalid_state_transition", {
      detail:
        "Only the conversation's last reply can be tried again, and only once it has failed or been stopped.",
    }),
  /** The refusal when no worker of this deployment could run the model. */
  providerUnavailable: () =>
    new ProblemException("provider_unavailable", {
      detail:
        "AI isn't set up for this conversation's model on this deployment. Choose another model, or ask whoever runs it to add the provider.",
    }),
}
