/**
 * PLACEHOLDER BOT (phase 1). A simple rule-based player so the table is
 * playable while the engine is built. Phase 2 replaces it with the
 * range-based AI described in PLAN.md.
 *
 * It only reads the public view, so it can't see your cards.
 */
import { rankIndex, type Card } from "@/engine/cards";
import { Category, evaluate } from "@/engine/evaluator";
import type { PublicHandState } from "@/engine/types";
import type { Bot, BotDecision } from "./types";

/** Crude 0–1 preflop strength. */
function preflopStrength([a, b]: Card[]): number {
  const hi = Math.max(rankIndex(a), rankIndex(b));
  const lo = Math.min(rankIndex(a), rankIndex(b));
  const pair = hi === lo;
  const suited = a[1] === b[1];
  let s = (hi + lo) / 24; // 0..1
  if (pair) s = 0.55 + (hi / 12) * 0.45;
  if (suited) s += 0.06;
  if (hi - lo === 1) s += 0.04;
  return Math.min(1, s);
}

function roundTo(x: number, step: number) {
  return Math.max(step, Math.round(x / step) * step);
}

export const placeholderBot: Bot = {
  name: "Rookie",
  decide(view: PublicHandState): BotDecision {
    const legal = view.legal;
    if (!legal) throw new Error("Not my turn");
    const me = view.players.find((p) => p.id === view.viewerId)!;
    const cards = me.holeCards!;
    const bb = view.config.bigBlind;
    const pot = view.pot;
    const toCall = legal.callAmount;

    /** Bet or raise by `fraction` of the pot (after calling, for raises). */
    const betTo = (fraction: number) => {
      const to = view.currentBet + roundTo((pot + toCall) * fraction, bb / 2);
      return Math.min(legal.maxTo, Math.max(legal.minTo, to));
    };
    // The reason text always ends with the action actually taken.
    const passive = (why: string): BotDecision =>
      legal.canCheck
        ? { action: { type: "check" }, reasoning: `${why} Checking.` }
        : { action: { type: "call" }, reasoning: `${why} Calling ${toCall}.` };
    const foldOrCheck = (why: string): BotDecision =>
      legal.canCheck
        ? { action: { type: "check" }, reasoning: `${why} Checking.` }
        : { action: { type: "fold" }, reasoning: `${why} Folding.` };
    const aggressive = (fraction: number, why: string): BotDecision => {
      if (legal.canBet) {
        const to = betTo(fraction);
        return { action: { type: "bet", to }, reasoning: `${why} Betting ${to}.` };
      }
      if (legal.canRaise) {
        const to = betTo(fraction);
        return { action: { type: "raise", to }, reasoning: `${why} Raising to ${to}.` };
      }
      return passive(why);
    };

    const priceOk = (maxOdds: number) => toCall / (pot + toCall) <= maxOdds;

    if (view.street === "preflop") {
      const s = preflopStrength(cards);
      if (s >= 0.8) return aggressive(1, `Strong starting hand (${s.toFixed(2)}).`);
      if (s >= 0.5) return toCall > 4 * bb ? foldOrCheck("Decent hand, but the raise is too big.") : passive("Playable hand.");
      return toCall <= bb / 2 + 0.001 || legal.canCheck ? passive("Cheap to see a flop.") : foldOrCheck("Weak hand.");
    }

    const made = evaluate([...cards, ...view.board]);
    const boardOnly = view.board.length >= 5 ? evaluate(view.board).category : -1;
    const improves = made.category > boardOnly;

    if (made.category >= Category.TwoPair && improves) return aggressive(0.75, `${made.description}: worth a value bet.`);
    if (made.category === Category.Pair && improves) {
      if (toCall === 0) return aggressive(0.5, `${made.description}: worth a small value bet.`);
      return priceOk(0.35) ? passive(`${made.description} and the price is fine.`) : foldOrCheck(`${made.description}, but the bet is too big.`);
    }
    if (toCall === 0) return passive("Nothing yet.");
    return priceOk(0.2) ? passive("Small bet, cheap to look.") : foldOrCheck("Missed, and the bet is too big.");
  },
};
