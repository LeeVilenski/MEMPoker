/**
 * Fast, simple bot for the tables you're not sitting at.
 *
 * It needs to be quick (a 2,000-player field means ~220 tables each playing
 * a hand every time you do), so it uses charts and made-hand categories
 * rather than range reading. It only looks at its own cards and the public
 * betting.
 */
import type { Rng } from "@/engine/cards";
import { categoryOf, cardToInt, score } from "@/engine/fastEval";
import { legalActions } from "@/engine/game";
import type { HandState, PlayerAction } from "@/engine/types";
import { COMBO_INDEX, PREFLOP_STRENGTH } from "@/ai/combos";
import { openWidth, PUSH_FOLD_BB, pushWidth } from "@/ai/likelihood";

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

export function simDecide(state: HandState, rng: Rng): PlayerAction {
  const legal = legalActions(state)!;
  const idx = state.toAct!;
  const p = state.players[idx];
  const bb = state.config.bigBlind;
  const hole = p.holeCards.map(cardToInt);
  const pot = state.players.reduce((t, x) => t + x.committedTotal, 0) + (state.deadMoney ?? 0);
  const toCall = legal.callAmount;
  const stackBB = (p.stack + p.committedStreet) / bb;
  const potOdds = toCall / (pot + toCall);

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
      if (stackBB <= PUSH_FOLD_BB) return s >= 1 - pushWidth(stackBB, behind, headsUp) ? raiseTo(legal.maxTo) : passive();
      return s >= 1 - openWidth(behind, headsUp) ? raiseTo(bb * 2.2) : passive();
    }
    // Facing a raise.
    const bigCall = toCall >= p.stack * 0.35 || state.players.some((o) => o !== p && o.allIn);
    if (bigCall) {
      const needTop = Math.min(0.45, Math.max(0.06, 0.12 + 0.6 * (0.5 - potOdds) * 0.5));
      return s >= 1 - needTop ? call() : passive();
    }
    if (s >= 0.95) return stackBB <= 25 ? raiseTo(legal.maxTo) : raiseTo(state.currentBet * 3);
    if (s >= 0.78 || (p.position === "BB" && s >= 0.55 && potOdds < 0.3)) return call();
    return passive();
  }

  const board = state.board.map(cardToInt);
  const level = madeLevel(hole, board);
  if (toCall === 0) {
    if (level >= 2) return raiseTo(pot * 0.6);
    if (level === 0 && rng() < 0.2) return raiseTo(pot * 0.5);
    return { type: "check" };
  }
  const allInCall = toCall >= p.stack;
  if (level === 3) return rng() < 0.35 && legal.canRaise ? raiseTo(state.currentBet * 3) : call();
  if (level === 2) return potOdds < 0.42 ? call() : passive();
  if (level === 1) return potOdds < 0.25 && !allInCall ? call() : passive();
  return passive();
}
