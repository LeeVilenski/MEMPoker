/** The AI's request/response surface, shared by the worker and the main-thread fallback. */
import type { HandState, PublicHandState } from "@/engine/types";
import { reviewHand, type HandReview } from "./coach";
import type { OpponentModel } from "./likelihood";
import { createRangeBot, type BotProfile, type ThinkingDecision } from "./rangeBot";

export type AiRequest =
  | { type: "decide"; profile: BotProfile; seed: string; view: PublicHandState; models: Record<string, OpponentModel>; riskFactor?: number }
  | { type: "review"; hand: HandState; heroId: string; models: Record<string, OpponentModel>; riskFactor?: number };

export type AiResponse<R extends AiRequest> = R extends { type: "decide" } ? ThinkingDecision : HandReview;

export function handleRequest(req: AiRequest): ThinkingDecision | HandReview {
  if (req.type === "decide") {
    // Only the public view is ever passed in: no opponent cards, deck or seed.
    return createRangeBot(req.profile, req.seed, () => req.models).decide(req.view, [], req.riskFactor ?? 1) as ThinkingDecision;
  }
  return reviewHand(req.hand, req.heroId, req.models, req.riskFactor ?? 1);
}
