import type { PlayerAction, PublicHandState } from "@/engine/types";

export interface BotDecision {
  action: PlayerAction;
  /** Plain-English reasoning, stored with the hand for the review screen. */
  reasoning: string;
}

/**
 * A bot only ever receives the public view: its own cards, the board and the
 * betting. It never sees the opponent's cards or the deck.
 */
export interface Bot {
  name: string;
  decide(view: PublicHandState): BotDecision;
}
