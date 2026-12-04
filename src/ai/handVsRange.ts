/**
 * "How good is my hand, really?"
 *
 * Splits one opponent's likely hands (a weighted range from the reader) into
 * the ones that beat you right now, the ones you beat, and ties, with real
 * example hands for each. On the flop and turn it also finds the hands you
 * beat that can still catch up on the next card, and how many cards give you
 * the lead when you're behind.
 *
 * Uses only your cards, the board and the range: nothing hidden.
 */
import { prettyCard } from "@/engine/cards";
import { categoryOf, intToCard, score } from "@/engine/fastEval";
import { COMBO_A, COMBO_B, COMBO_CLASS, COMBO_INDEX, NUM_COMBOS } from "./combos";
import { Bucket, strengthTable } from "./strength";

export interface HandGroup {
  /** Share of the opponent's range (by weight), 0–1. */
  share: number;
  /** Up to 3 example hands, one per hand type, heaviest first: "K♥Q♥". */
  examples: string[];
}

export interface CatchUpGroup extends HandGroup {
  /** Weighted average number of next cards that put them ahead. */
  outs: number;
}

export type RungKey =
  | "straight-flush"
  | "quads"
  | "full-house"
  | "flush"
  | "straight"
  | "trips"
  | "two-pair"
  | "top-pair"
  | "lower-pair"
  | "draw"
  | "nothing";

export const RUNG_LABELS: Record<RungKey, string> = {
  "straight-flush": "Straight flush",
  quads: "Four of a kind",
  "full-house": "Full house",
  flush: "Flush",
  straight: "Straight",
  trips: "Three of a kind",
  "two-pair": "Two pair",
  "top-pair": "Top pair or an overpair",
  "lower-pair": "A smaller pair",
  draw: "A draw",
  nothing: "Nothing yet",
};

const RUNG_ORDER: RungKey[] = ["straight-flush", "quads", "full-house", "flush", "straight", "trips", "two-pair", "top-pair", "lower-pair", "draw", "nothing"];

export interface LadderRung {
  key: RungKey;
  label: string;
  /** Share of their range on this rung. */
  share: number;
  examples: string[];
  /** Your hand sits on this rung. */
  you?: boolean;
}

export interface HandVsRange {
  /** Your hand's rung on the ladder. */
  yourRung: RungKey;
  beatsYou: HandGroup;
  youBeat: HandGroup;
  ties: HandGroup;
  /**
   * Part of `youBeat` that can pass you on the next card (flop and turn only):
   * flush and straight draws, overcards and so on. Its share is of the whole range.
   */
  catchUp?: CatchUpGroup;
  /**
   * When some hands beat you (flop and turn only): how many next cards give
   * you the lead over them, weighted by how much of their range each card
   * turns around. Rounded to whole cards.
   */
  yourOuts?: number;
  /** Their range on the board's hand ladder, best hands first. Only rungs they reach, plus yours. */
  ladder: LadderRung[];
}

/** A hand that only reaches the next card's lead this often isn't counted as "catching up". */
const CATCH_UP_MIN = 3.5 / 45;

function rungOf(bucket: Bucket, made: number): RungKey {
  switch (bucket) {
    case Bucket.Monster:
      return (["nothing", "nothing", "two-pair", "trips", "straight", "flush", "full-house", "quads", "straight-flush"] as RungKey[])[categoryOf(made)];
    case Bucket.TopPair:
      return "top-pair";
    case Bucket.WeakPair:
      return "lower-pair";
    case Bucket.Draw:
      return "draw";
    default:
      return "nothing";
  }
}

const comboText = (i: number) => `${prettyCard(intToCard(COMBO_A[i]))}${prettyCard(intToCard(COMBO_B[i]))}`;

/** Higher card first, so examples read "K♥Q♥" not "Q♥K♥". */
function orderedComboText(i: number): string {
  const a = COMBO_A[i];
  const b = COMBO_B[i];
  return a % 13 >= b % 13 ? comboText(i) : `${prettyCard(intToCard(b))}${prettyCard(intToCard(a))}`;
}

/**
 * Up to `n` example hands from a set of combos: the heaviest hand type first,
 * one combo per type so the examples show the variety ("8♦8♠, J♠8♠", not
 * three different suits of the same pair). Only types carrying real weight.
 *
 * Within a type, among combos of about the same weight, prefer the one that
 * scores highest on `prefer` (e.g. strength, so T♥9♥ shows on a two-heart
 * board), then suits not already shown, so examples don't all look alike.
 */
export function pickExamples(combos: number[], w: ArrayLike<number>, n = 3, prefer?: ArrayLike<number>): string[] {
  const byClass = new Map<string, { total: number; max: number; members: number[] }>();
  for (const i of combos) {
    const c = byClass.get(COMBO_CLASS[i]);
    if (!c) byClass.set(COMBO_CLASS[i], { total: w[i], max: w[i], members: [i] });
    else {
      c.total += w[i];
      c.max = Math.max(c.max, w[i]);
      c.members.push(i);
    }
  }
  const sorted = [...byClass.values()].sort((a, b) => b.total - a.total || a.members[0] - b.members[0]);
  const top = sorted[0]?.total ?? 0;
  const usedSuits = new Map<number, number>();
  const suitOf = (c: number) => (c / 13) | 0;
  const out: string[] = [];
  for (const c of sorted.filter((x) => x.total >= top * 0.15).slice(0, n)) {
    let best = -1;
    let bestKey = -Infinity;
    for (const i of c.members) {
      if (w[i] < c.max * 0.9) continue;
      const fresh = -((usedSuits.get(suitOf(COMBO_A[i])) ?? 0) + (usedSuits.get(suitOf(COMBO_B[i])) ?? 0));
      const key = (prefer ? prefer[i] * 100 : 0) + fresh;
      if (key > bestKey) {
        bestKey = key;
        best = i;
      }
    }
    for (const card of [COMBO_A[best], COMBO_B[best]]) usedSuits.set(suitOf(card), (usedSuits.get(suitOf(card)) ?? 0) + 1);
    out.push(orderedComboText(best));
  }
  return out;
}

/**
 * Your hand against one opponent's weighted range on this board.
 * Needs a flop, turn or river (before the flop, use the preflop chart).
 */
export function handVsRange(hero: [number, number], board: number[], weights: ArrayLike<number>): HandVsRange {
  if (board.length < 3) throw new Error("handVsRange needs a flop");
  const t = strengthTable(board);
  const heroIdx = COMBO_INDEX[hero[0] * 52 + hero[1]];
  const heroMade = t.made[heroIdx];
  const dead = new Set([...hero, ...board]);

  const beats: number[] = [];
  const beaten: number[] = [];
  const tied: number[] = [];
  const rungs = new Map<RungKey, number[]>();
  let total = 0;
  for (let i = 0; i < NUM_COMBOS; i++) {
    const w = weights[i];
    if (!w || dead.has(COMBO_A[i]) || dead.has(COMBO_B[i])) continue;
    total += w;
    const m = t.made[i];
    (m > heroMade ? beats : m < heroMade ? beaten : tied).push(i);
    const r = rungOf(t.bucket[i] as Bucket, m);
    const list = rungs.get(r);
    if (list) list.push(i);
    else rungs.set(r, [i]);
  }

  const sum = (xs: number[]) => xs.reduce((a, i) => a + weights[i], 0);
  const group = (xs: number[]): HandGroup => ({ share: total ? sum(xs) / total : 0, examples: pickExamples(xs, weights, 3, t.strength) });
  const yourRung = rungOf(t.bucket[heroIdx] as Bucket, heroMade);

  const ladder: LadderRung[] = RUNG_ORDER.filter((k) => rungs.has(k) || k === yourRung).map((k) => {
    const xs = rungs.get(k) ?? [];
    return { key: k, label: RUNG_LABELS[k], ...group(xs), ...(k === yourRung ? { you: true } : {}) };
  });

  const result: HandVsRange = { yourRung, beatsYou: group(beats), youBeat: group(beaten), ties: group(tied), ladder };

  if (board.length < 5 && total > 0) {
    // Every card that could come next, with your hand's score after it.
    const next: number[] = [];
    for (let c = 0; c < 52; c++) if (!dead.has(c)) next.push(c);
    const cards = new Int32Array(board.length + 3);
    for (let k = 0; k < board.length; k++) cards[k + 2] = board[k];
    const n = board.length + 3;
    const heroAfter = new Map<number, number>();
    cards[0] = hero[0];
    cards[1] = hero[1];
    for (const c of next) {
      cards[n - 1] = c;
      heroAfter.set(c, score(cards, n));
    }
    // For one combo, the next cards (not in their hand) that change who's ahead.
    const flips = (i: number, theyLead: boolean): number => {
      cards[0] = COMBO_A[i];
      cards[1] = COMBO_B[i];
      let k = 0;
      let live = 0;
      for (const c of next) {
        if (c === COMBO_A[i] || c === COMBO_B[i]) continue;
        live++;
        cards[n - 1] = c;
        const theirs = score(cards, n);
        const mine = heroAfter.get(c)!;
        if (theyLead ? mine > theirs : theirs > mine) k++;
      }
      return live ? k / live : 0;
    };

    const catching: number[] = [];
    // Examples favour the hands that catch up most often (T♥9♥ over T♣9♣ on a two-heart board).
    const danger = new Float64Array(NUM_COMBOS);
    let outsW = 0;
    let catchW = 0;
    for (const i of beaten) {
      const f = flips(i, false);
      if (f >= CATCH_UP_MIN) {
        catching.push(i);
        danger[i] = f * weights[i];
        outsW += danger[i];
        catchW += weights[i];
      }
    }
    if (catching.length) {
      const unseen = next.length - 2;
      result.catchUp = {
        share: catchW / total,
        examples: pickExamples(catching, danger, 3, t.strength),
        outs: Math.round((outsW / catchW) * unseen),
      };
    }

    const beatsW = sum(beats);
    if (beatsW > 0) {
      let turned = 0;
      for (const i of beats) turned += flips(i, true) * weights[i];
      result.yourOuts = Math.round((turned / beatsW) * (next.length - 2));
    }
  }
  return result;
}

/**
 * Several opponents: the chance at least one of them beats you right now.
 * Each beats you `p` of the time on their own; treated as independent (card
 * removal between them is small), so 3 players at 1 in 5 each → about half.
 */
export function someoneBeatsYou(beatShares: number[]): number {
  return 1 - beatShares.reduce((acc, p) => acc * (1 - p), 1);
}
