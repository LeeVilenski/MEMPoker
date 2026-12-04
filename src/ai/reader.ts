/**
 * Range reader: rebuilds every opponent's range from the public action log.
 *
 * Each opponent starts with all 1,326 combos (minus cards the bot can see).
 * Every action they take multiplies each combo's weight by the likelihood of
 * that action with that hand. Nothing here can see hidden cards: the input
 * is the public view only.
 */
import { cardToInt } from "@/engine/fastEval";
import type { LogEntry, PublicHandState } from "@/engine/types";
import { COMBO_A, COMBO_B, NUM_COMBOS } from "./combos";
import {
  openWidth,
  PUSH_FOLD_BB,
  pushWidth,
  pBet,
  pCall,
  pCheck,
  pCheckOption,
  pLimp,
  pOpenRaise,
  pPreflopCall,
  pPreflopRaise,
  pRaise,
  preflopDefend,
  STANDARD_MODEL,
  type OpponentModel,
} from "./likelihood";
import { Bucket, BUCKET_LABELS, PREFLOP_BUCKET_LABELS, strengthTable } from "./strength";

export interface ReadStep {
  street: string;
  text: string;
  /** Share of starting hands still weighted in, after this action. */
  width: number;
}

export interface OpponentRead {
  playerId: string;
  name: string;
  position: string;
  weights: Float64Array;
  steps: ReadStep[];
}

/** Weighted percentile of `strength` within the range (0 = weakest held). */
export function relativePercentile(weights: Float64Array, strength: Float32Array): Float32Array {
  const idx: number[] = [];
  let total = 0;
  for (let i = 0; i < NUM_COMBOS; i++) if (weights[i] > 0) { idx.push(i); total += weights[i]; }
  idx.sort((a, b) => strength[a] - strength[b]);
  const rel = new Float32Array(NUM_COMBOS);
  let below = 0;
  for (let j = 0; j < idx.length; ) {
    let k = j;
    let tieWeight = 0;
    while (k < idx.length && strength[idx[k]] === strength[idx[j]]) tieWeight += weights[idx[k++]];
    const p = total > 0 ? (below + tieWeight / 2) / total : 0.5;
    for (let m = j; m < k; m++) rel[idx[m]] = p;
    below += tieWeight;
    j = k;
  }
  return rel;
}

/**
 * For every combo, the share of `target`'s weight it beats on this board
 * (ties count half). Used to ask "how does this hand do against the range
 * that player has represented?" rather than "where does it sit in its own range?".
 */
const orderCache = new WeakMap<Float32Array, Int32Array>();
export function percentileAgainst(target: Float64Array, strength: Float32Array): Float32Array {
  let order = orderCache.get(strength);
  if (!order) {
    order = Int32Array.from({ length: NUM_COMBOS }, (_, i) => i).sort((a, b) => strength[a] - strength[b]);
    orderCache.set(strength, order);
  }
  let total = 0;
  for (let i = 0; i < NUM_COMBOS; i++) total += target[i];
  const out = new Float32Array(NUM_COMBOS);
  let below = 0;
  for (let j = 0; j < NUM_COMBOS; ) {
    let k = j;
    let tie = 0;
    while (k < NUM_COMBOS && strength[order[k]] === strength[order[j]]) tie += target[order[k++]];
    const p = total > 0 ? (below + tie / 2) / total : 0.5;
    for (let m = j; m < k; m++) out[order[m]] = p;
    below += tie;
    j = k;
  }
  return out;
}

export function rangeWidth(w: Float64Array, start: number): number {
  let s = 0;
  for (let i = 0; i < NUM_COMBOS; i++) s += w[i];
  return start > 0 ? s / start : 0;
}

/** Share of the range in each bucket, strongest first. */
export function bucketBreakdown(w: Float64Array, board: number[]): { label: string; share: number }[] {
  const t = strengthTable(board);
  const sums = [0, 0, 0, 0, 0];
  let total = 0;
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (w[i] <= 0) continue;
    sums[t.bucket[i]] += w[i];
    total += w[i];
  }
  const labels = board.length === 0 ? PREFLOP_BUCKET_LABELS : BUCKET_LABELS;
  return [Bucket.Monster, Bucket.TopPair, Bucket.WeakPair, Bucket.Draw, Bucket.Nothing].map((b) => ({
    label: labels[b],
    share: total > 0 ? sums[b] / total : 0,
  }));
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function zeroBlocked(w: Float64Array, dead: number[]) {
  if (!dead.length) return;
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (w[i] === 0) continue;
    for (const d of dead) if (COMBO_A[i] === d || COMBO_B[i] === d) { w[i] = 0; break; }
  }
}

/**
 * Read every live opponent's range from the log.
 * `models` lets phase 4 plug in what the bot has learned about each player.
 */
export function readRanges(
  view: PublicHandState,
  models: Record<string, OpponentModel> = {},
): OpponentRead[] {
  const me = view.players.find((p) => p.id === view.viewerId)!;
  const myCards = (me.holeCards ?? []).map(cardToInt);
  const n = view.players.length;
  const headsUp = n === 2;
  const bb = view.config.bigBlind;

  const reads = new Map<string, OpponentRead>();
  for (const p of view.players) {
    if (p.id === me.id) continue;
    const w = new Float64Array(NUM_COMBOS).fill(1);
    zeroBlocked(w, myCards);
    reads.set(p.id, { playerId: p.id, name: p.name, position: p.position, weights: w, steps: [] });
  }
  const startTotal = NUM_COMBOS; // width is reported against all starting hands

  let board: number[] = [];
  let raises = 0; // preflop raises so far
  let limpers = 0;
  // Who has acted preflop, to know how many players are still behind an opener.
  const actedPreflop = new Set<string>();
  const folded = new Set<string>();

  // Preflop action order: seat after BB (or the button heads-up).
  const btn = view.config.buttonIndex;
  const order = Array.from({ length: n }, (_, i) => (btn + (headsUp ? 0 : 3) + i) % n).map((i) => view.players[i].id);

  for (const e of view.log as LogEntry[]) {
    if (e.kind === "street") {
      board = e.board.map(cardToInt);
      for (const r of reads.values()) zeroBlocked(r.weights, board);
      continue;
    }
    if (e.kind !== "action") continue;
    const actor = e.playerId;
    const read = reads.get(actor);
    const m = models[actor] ?? STANDARD_MODEL;
    const p = view.players.find((x) => x.id === actor)!;

    if (read && e.action !== "fold") {
      const w = read.weights;
      let text = "";
      if (e.street === "preflop") {
        const t = strengthTable([]);
        const abs = t.strength;
        const isBB = p.position === "BB";
        if (raises === 0) {
          const behind = order.filter((id) => !actedPreflop.has(id) && id !== actor && !folded.has(id)).length;
          const shove = e.action === "raise" && e.isAllIn && e.to / bb <= PUSH_FOLD_BB + 3;
          const width = shove ? pushWidth(e.to / bb, behind, headsUp) : openWidth(behind, headsUp);
          if (e.action === "raise") {
            for (let i = 0; i < NUM_COMBOS; i++) if (w[i]) w[i] *= pOpenRaise(abs[i], width, m);
            text = shove
              ? `Shoved all-in for ${(e.to / bb).toFixed(1)} BB from ${e.position}`
              : `${limpers ? "Raised over a limp" : "Opened"} to ${e.to} from ${e.position}`;
          } else if (e.action === "call") {
            for (let i = 0; i < NUM_COMBOS; i++) if (w[i]) w[i] *= pLimp(abs[i], width, m);
            text = `Limped from ${e.position}`;
          } else if (e.action === "check") {
            for (let i = 0; i < NUM_COMBOS; i++) if (w[i]) w[i] *= pCheckOption(abs[i]);
            text = `Checked the big blind option`;
          }
        } else {
          const defend = preflopDefend(raises, isBB, headsUp, m);
          const rel = relativePercentile(w, abs);
          if (e.action === "call") {
            for (let i = 0; i < NUM_COMBOS; i++) if (w[i]) w[i] *= pPreflopCall(rel[i], defend);
            text = `Called ${raises === 1 ? "a raise" : `a ${raises + 1}-bet`} from ${e.position}${e.isAllIn ? " (all-in)" : ""}`;
          } else if (e.action === "raise") {
            // Big re-raises are much stronger than ordinary 3-bets: a deep all-in
            // or a 4-bet is almost always QQ+/AK, whatever the player's earlier range.
            const deepShove = e.isAllIn && e.to / bb > 25;
            const topShare = deepShove ? (raises >= 2 ? 0.035 : 0.05) * m.looseness * m.bluffiness ** 0.5 : raises >= 2 ? 0.06 * m.looseness : 0;
            if (topShare > 0) {
              for (let i = 0; i < NUM_COMBOS; i++) if (w[i]) w[i] *= Math.max(0.003, 1 / (1 + Math.exp(-(abs[i] - (1 - topShare)) / 0.01)));
            } else {
              for (let i = 0; i < NUM_COMBOS; i++) if (w[i]) w[i] *= pPreflopRaise(rel[i], defend, m);
            }
            text = `${raises + 2}-bet to ${e.to} from ${e.position}${e.isAllIn ? " (all-in)" : ""}`;
          } else if (e.action === "check") {
            text = "Checked";
          }
        }
      } else {
        const t = strengthTable(board);
        const rel = relativePercentile(w, t.strength);
        const facingF = e.toCallBefore > 0 ? e.toCallBefore / Math.max(1, e.potBefore - e.toCallBefore) : 0;
        const f = e.potFraction ?? 0;
        if (e.action === "bet") {
          for (let i = 0; i < NUM_COMBOS; i++) if (w[i]) w[i] *= pBet(rel[i], f, t.bucket[i] === Bucket.Draw, m);
          text = `Bet ${e.to} (${pct(f)} pot) on the ${e.street}`;
        } else if (e.action === "check") {
          // On the river there's nothing left to protect or draw to, so strong
          // hands bet for value: a check is judged by the hand's strength
          // against all hands, not just within what they had left.
          const river = e.street === "river";
          for (let i = 0; i < NUM_COMBOS; i++) if (w[i]) w[i] *= pCheck(river ? Math.max(rel[i], t.strength[i]) : rel[i]);
          text = `Checked the ${e.street}`;
        } else if (e.action === "call") {
          for (let i = 0; i < NUM_COMBOS; i++) if (w[i]) w[i] *= pCall(rel[i], facingF, m);
          text = `Called ${e.amount} (${pct(facingF)} pot bet) on the ${e.street}`;
        } else if (e.action === "raise") {
          for (let i = 0; i < NUM_COMBOS; i++) if (w[i]) w[i] *= pRaise(rel[i], t.bucket[i] === Bucket.Draw, m);
          text = `Raised to ${e.to} on the ${e.street}`;
        }
      }
      if (text) read.steps.push({ street: e.street, text, width: rangeWidth(w, startTotal) });
    }

    // Track preflop structure (for everyone, including the bot itself).
    if (e.street === "preflop") {
      actedPreflop.add(actor);
      if (e.action === "raise") raises++;
      if (e.action === "call" && raises === 0 && e.to <= bb) limpers++;
    }
    if (e.action === "fold") folded.add(actor);
  }

  return [...reads.values()].filter((r) => !folded.has(r.playerId) && !view.players.find((p) => p.id === r.playerId)!.folded);
}
