/**
 * Fast, simple bot for the tables you're not sitting at.
 *
 * It needs to be quick (a 2,000-player field means ~220 tables each playing
 * a hand every time you do), so it uses charts and made-hand categories
 * rather than range reading. It only looks at its own cards and the public
 * betting, plus tournament context (bubble pressure) that every player knows.
 *
 * Tuned against real tournaments (see realism.ts): deep stacks don't get it
 * all in with one pair, calling all-ins needs a hand that fits the depth,
 * and near the money medium stacks tighten up while big stacks steal more.
 */
import type { Rng } from "@/engine/cards";
import { categoryOf, cardToInt, score } from "@/engine/fastEval";
import { legalActions } from "@/engine/game";
import type { HandState, PlayerAction } from "@/engine/types";
import { COMBO_INDEX, PREFLOP_STRENGTH } from "@/ai/combos";
import { openWidth, PUSH_FOLD_BB, pushWidth } from "@/ai/likelihood";

export interface SimContext {
  /** Bubble factor per player id (1 = chips are money). */
  bf: Record<string, number>;
  /** 0 = money far away … 1 = on the bubble. */
  bubble: number;
  /** Average stack in the tournament. */
  avgStack: number;
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

function playersBehind(state: HandState, idx: number): number {
  const n = state.players.length;
  const offset = (idx - state.config.buttonIndex + n) % n;
  if (n === 2) return 1;
  if (offset === 0) return 2;
  if (offset === 1) return 1;
  if (offset === 2) return 0;
  return n - offset + 2;
}

/** 0 = nothing, 1 = weak pair, 2 = top pair or better, 3 = two pair+ using a hole card. */
function madeLevel(hole: number[], board: number[]): number {
  const all = score([...hole, ...board]);
  const cat = categoryOf(all);
  const boardCat = board.length >= 5 ? categoryOf(score(board)) : boardPairs(board);
  if (cat >= 2 && cat > boardCat) return 3;
  if (cat === 1 && boardCat === 0) {
    const pairRank = Math.floor(all / 16 ** 4) % 16;
    const top = Math.max(...board.map((c) => c % 13));
    return pairRank >= top ? 2 : 1;
  }
  return cat > boardCat ? 1 : 0;
}

function boardPairs(board: number[]): number {
  const counts = new Map<number, number>();
  for (const c of board) counts.set(c % 13, (counts.get(c % 13) ?? 0) + 1);
  const max = Math.max(...counts.values());
  if (max >= 3) return 3;
  return [...counts.values()].filter((v) => v === 2).length >= 2 ? 2 : max === 2 ? 1 : 0;
}

export function simDecide(state: HandState, rng: Rng, ctx?: SimContext): PlayerAction {
  const legal = legalActions(state)!;
  const idx = state.toAct!;
  const p = state.players[idx];
  const bb = state.config.bigBlind;
  const hole = p.holeCards.map(cardToInt);
  const pot = state.players.reduce((t, x) => t + x.committedTotal, 0) + (state.deadMoney ?? 0);
  const toCall = legal.callAmount;
  const stackBB = (p.stack + p.committedStreet) / bb;
  const potOdds = toCall / (pot + toCall);
  const bf = ctx?.bf[p.id] ?? 1;
  const bigStack = ctx ? p.stack + p.committedTotal > 1.8 * ctx.avgStack : false;

  const passive = (): PlayerAction => (legal.canCheck ? { type: "check" } : { type: "fold" });
  const call = (): PlayerAction => (legal.canCall ? { type: "call" } : { type: "check" });
  const raiseTo = (to: number): PlayerAction => {
    const t = Math.min(legal.maxTo, Math.max(legal.minTo, Math.round(to)));
    if (legal.canBet) return { type: "bet", to: t };
    if (legal.canRaise) return { type: "raise", to: t };
    return call();
  };

  if (state.street === "preflop") {
    const s = PREFLOP_STRENGTH[COMBO_INDEX[hole[0] * 52 + hole[1]]];
    let raises = 0;
    for (const e of state.log) if (e.kind === "action" && e.action === "raise") raises++;
    const headsUp = state.players.length === 2;
    const behind = playersBehind(state, idx);

    if (raises === 0) {
      if (legal.canCheck) return s > 0.9 && legal.canRaise ? raiseTo(state.currentBet * 3) : { type: "check" };
      if (stackBB <= PUSH_FOLD_BB) {
        // Very short stacks can't wait; others tighten with bubble pressure.
        const pressure = stackBB <= 4 ? 1 : bf ** 0.8;
        return s >= 1 - pushWidth(stackBB, behind, headsUp) / pressure ? raiseTo(legal.maxTo) : passive();
      }
      // Big stacks attack the bubble; medium stacks tighten.
      const steal = ctx && bigStack && ctx.bubble > 0.3 ? 1.4 : 1;
      const width = clamp((openWidth(behind, headsUp) * steal) / Math.sqrt(bf), 0.05, 0.9);
      return s >= 1 - width ? raiseTo(bb * 2.2) : passive();
    }

    // Facing a raise. How deep is the call, in big blinds?
    const callBB = toCall / bb;
    const allInCall = toCall >= p.stack || state.players.some((o) => o !== p && o.allIn && !o.folded);
    if (allInCall || toCall >= p.stack * 0.35) {
      // Calling for (most of) your stack: the deeper it is, the stronger you need.
      const depthTop = clamp(2 / Math.max(1, callBB), 0.025, 0.45);
      const oddsAdj = clamp(1 + (0.45 - potOdds) * 1.5, 0.6, 1.6);
      const needTop = clamp((depthTop * oddsAdj) / bf ** 2, 0.015, 0.45);
      return s >= 1 - needTop ? call() : passive();
    }
    if (raises >= 2) {
      // Facing a 3-bet or more: only the very top continues.
      if (s >= 0.985) return stackBB <= 40 ? raiseTo(legal.maxTo) : raiseTo(state.currentBet * 2.3);
      if (s >= 0.95 && toCall < p.stack * 0.2) return call();
      return passive();
    }
    if (s >= 0.95) return stackBB <= 25 ? raiseTo(legal.maxTo) : raiseTo(state.currentBet * 3);
    const callBar = p.position === "BB" && potOdds < 0.3 ? 0.55 : 0.78;
    if (s >= 1 - (1 - callBar) / Math.sqrt(bf)) return call();
    return passive();
  }

  const board = state.board.map(cardToInt);
  const level = madeLevel(hole, board);
  const short = stackBB <= 20;
  if (toCall === 0) {
    if (level >= 2) return raiseTo(pot * 0.6);
    if (level === 0 && rng() < 0.2 / bf) return raiseTo(pot * 0.5);
    return { type: "check" };
  }
  // Facing a bet: how much of the stack is at stake?
  const stakeShare = toCall / Math.max(1, p.stack + p.committedStreet);
  const bigBet = toCall > pot * 0.75 || stakeShare > 0.35;
  if (level === 3) {
    if (rng() < 0.25 && legal.canRaise && !bigBet) return raiseTo(state.currentBet * 3);
    return stakeShare > 0.6 && bf > 1.4 && rng() < 0.3 ? passive() : call();
  }
  if (level === 2) {
    // Deep stacks don't stack off with one pair; short stacks and pressure-free spots do.
    if (bigBet && !short) return passive();
    return potOdds < 0.42 / bf ? call() : passive();
  }
  if (level === 1) return potOdds < 0.25 / bf && !bigBet ? call() : passive();
  return passive();
}
