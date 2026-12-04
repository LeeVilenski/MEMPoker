/** The AI's request/response surface, shared by the worker and the main-thread fallback. */
import type { HandState, PublicHandState } from "@/engine/types";
import { reviewHand, type HandReview } from "./coach";
import type { OpponentModel } from "./likelihood";
import { createRangeBot, type BotProfile, type ThinkingDecision } from "./rangeBot";
import { completeRound, type TournamentState } from "@/tournament/field";
import { assistHand, type HandAssist, type HelperMode } from "./assist";

export type AiRequest =
  | { type: "decide"; profile: BotProfile; seed: string; view: PublicHandState; models: Record<string, OpponentModel>; riskFactor?: number }
  | { type: "review"; hand: HandState; heroId: string; models: Record<string, OpponentModel>; riskFactor?: number }
  /** The live hand helper: only your public view, never anyone else's cards. */
  | { type: "assist"; view: PublicHandState; models: Record<string, OpponentModel>; mode: Exclude<HelperMode, "off">; riskFactor?: number }
  /** Finish a tournament round (your table's hand + every other table), or several rounds after you've busted. */
  | { type: "round"; t: TournamentState; heroHand: HandState | null; rounds?: number };

export function handleRequest(req: AiRequest): ThinkingDecision | HandReview | TournamentState | HandAssist {
  if (req.type === "assist") return assistHand(req.view, req.models, req.mode, req.riskFactor ?? 1);
  if (req.type === "round") {
    let t = completeRound(req.t, req.heroHand);
    for (let i = 1; i < (req.rounds ?? 1) && !t.finished; i++) t = completeRound(t, null);
    return t;
  }
  if (req.type === "decide") {
    // Only the public view is ever passed in: no opponent cards, deck or seed.
    return createRangeBot(req.profile, req.seed, () => req.models).decide(req.view, [], req.riskFactor ?? 1) as ThinkingDecision;
  }
  return reviewHand(req.hand, req.heroId, req.models, req.riskFactor ?? 1);
}
