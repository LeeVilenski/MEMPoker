/**
 * Monte Carlo equity of a known hand against one or more weighted ranges.
 */
import type { Rng } from "@/engine/cards";
import { score } from "@/engine/fastEval";
import { COMBO_A, COMBO_B, NUM_COMBOS } from "./combos";

interface Sampler {
  idx: Int32Array;
  cum: Float64Array;
  total: number;
}

function makeSampler(w: Float64Array, dead: Set<number>): Sampler | null {
  const idx: number[] = [];
  const cum: number[] = [];
  let total = 0;
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (w[i] <= 0 || dead.has(COMBO_A[i]) || dead.has(COMBO_B[i])) continue;
    total += w[i];
    idx.push(i);
    cum.push(total);
  }
  if (!idx.length) return null;
  return { idx: Int32Array.from(idx), cum: Float64Array.from(cum), total };
}

function sample(s: Sampler, rng: Rng): number {
  const x = rng() * s.total;
  let lo = 0;
  let hi = s.cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (s.cum[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return s.idx[lo];
}

/**
 * Share of the pot my hand wins on average (ties split) against all the
 * given ranges at once, running out the rest of the board.
 */
export function equityVsRanges(
  hero: [number, number],
  board: number[],
  ranges: Float64Array[],
  rng: Rng,
  samples = 1500,
): number {
  const dead = new Set([...hero, ...board]);
  const samplers = ranges.map((w) => makeSampler(w, dead));
  if (samplers.some((s) => !s)) return 1; // an empty range can't beat us

  const deck: number[] = [];
  for (let c = 0; c < 52; c++) if (!dead.has(c)) deck.push(c);
  const hand = new Int32Array(7);
  const full = new Int32Array(5);
  for (let k = 0; k < board.length; k++) full[k] = board[k];

  let won = 0;
  let done = 0;
  const used = new Set<number>();
  for (let t = 0; t < samples * 3 && done < samples; t++) {
    used.clear();
    const opp: number[] = [];
    let ok = true;
    for (const s of samplers as Sampler[]) {
      const c = sample(s, rng);
      const a = COMBO_A[c];
      const b = COMBO_B[c];
      if (used.has(a) || used.has(b)) { ok = false; break; }
      used.add(a);
      used.add(b);
      opp.push(a, b);
    }
    if (!ok) continue;

    // Deal the rest of the board from cards not used.
    let filled = board.length;
    while (filled < 5) {
      const c = deck[Math.floor(rng() * deck.length)];
      if (used.has(c)) continue;
      used.add(c);
      full[filled++] = c;
    }

    hand[0] = hero[0];
    hand[1] = hero[1];
    for (let k = 0; k < 5; k++) hand[2 + k] = full[k];
    const mine = score(hand);
    let ties = 0;
    let lost = false;
    for (let o = 0; o < opp.length; o += 2) {
      hand[0] = opp[o];
      hand[1] = opp[o + 1];
      const s = score(hand);
      if (s > mine) { lost = true; break; }
      if (s === mine) ties++;
    }
    if (!lost) won += 1 / (ties + 1);
    done++;
  }
  return done ? won / done : 0.5;
}

export interface PotShare {
  amount: number;
  /** Indices into `ranges` of the opponents who can win this pot (you always can). */
  eligible: number[];
}

/**
 * Equity when there are side pots: an all-in player only competes for the pots
 * they paid into, so you can lose to them and still win a side pot against the
 * rest. Returns your win chance per pot, and the average chips you gain and lose
 * against `cost` (the chips this decision puts in).
 */
export function equityByPot(
  hero: [number, number],
  board: number[],
  ranges: Float64Array[],
  pots: PotShare[],
  cost: number,
  rng: Rng,
  samples = 1500,
): { perPot: number[]; gain: number; loss: number } {
  const perPot = pots.map(() => 0);
  const dead = new Set([...hero, ...board]);
  const samplers = ranges.map((w) => makeSampler(w, dead));
  if (samplers.some((s) => !s)) {
    const won = pots.reduce((a, p) => a + p.amount, 0);
    return { perPot: pots.map(() => 1), gain: Math.max(0, won - cost), loss: 0 };
  }
  const deck: number[] = [];
  for (let c = 0; c < 52; c++) if (!dead.has(c)) deck.push(c);
  const hand = new Int32Array(7);
  const full = new Int32Array(5);
  for (let k = 0; k < board.length; k++) full[k] = board[k];
  const oppScore: number[] = ranges.map(() => 0);
  let gain = 0;
  let loss = 0;
  let done = 0;
  const used = new Set<number>();
  for (let t = 0; t < samples * 3 && done < samples; t++) {
    used.clear();
    const opp: number[] = [];
    let ok = true;
    for (const s of samplers as Sampler[]) {
      const c = sample(s, rng);
      const a = COMBO_A[c];
      const b = COMBO_B[c];
      if (used.has(a) || used.has(b)) { ok = false; break; }
      used.add(a);
      used.add(b);
      opp.push(a, b);
    }
    if (!ok) continue;
    let filled = board.length;
    while (filled < 5) {
      const c = deck[Math.floor(rng() * deck.length)];
      if (used.has(c)) continue;
      used.add(c);
      full[filled++] = c;
    }
    for (let k = 0; k < 5; k++) hand[2 + k] = full[k];
    hand[0] = hero[0];
    hand[1] = hero[1];
    const mine = score(hand);
    for (let o = 0; o < ranges.length; o++) {
      hand[0] = opp[2 * o];
      hand[1] = opp[2 * o + 1];
      oppScore[o] = score(hand);
    }
    let won = 0;
    pots.forEach((p, k) => {
      let ties = 0;
      for (const o of p.eligible) {
        if (oppScore[o] > mine) return;
        if (oppScore[o] === mine) ties++;
      }
      perPot[k] += 1 / (ties + 1);
      won += p.amount / (ties + 1);
    });
    if (won >= cost) gain += won - cost;
    else loss += cost - won;
    done++;
  }
  if (!done) return { perPot: pots.map(() => 0.5), gain: 0, loss: 0 };
  return { perPot: perPot.map((x) => x / done), gain: gain / done, loss: loss / done };
}
