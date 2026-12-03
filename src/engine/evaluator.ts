/**
 * Hand evaluator for 5–7 cards. Returns a comparable numeric score
 * (higher is better), the category, a human description and the best 5 cards.
 */
import { type Card, rankIndex, suitOf, type Suit } from "./cards";

export enum Category {
  HighCard = 0,
  Pair = 1,
  TwoPair = 2,
  Trips = 3,
  Straight = 4,
  Flush = 5,
  FullHouse = 6,
  Quads = 7,
  StraightFlush = 8,
}

export const CATEGORY_NAMES: Record<Category, string> = {
  [Category.HighCard]: "High Card",
  [Category.Pair]: "Pair",
  [Category.TwoPair]: "Two Pair",
  [Category.Trips]: "Three of a Kind",
  [Category.Straight]: "Straight",
  [Category.Flush]: "Flush",
  [Category.FullHouse]: "Full House",
  [Category.Quads]: "Four of a Kind",
  [Category.StraightFlush]: "Straight Flush",
};

export interface HandValue {
  score: number;
  category: Category;
  /** Ranks (0–12) that define the hand, most significant first. */
  ranks: number[];
  description: string;
  best5: Card[];
}

const RANK_NAMES = ["Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Jack", "Queen", "King", "Ace"];
const RANK_PLURALS = ["Twos", "Threes", "Fours", "Fives", "Sixes", "Sevens", "Eights", "Nines", "Tens", "Jacks", "Queens", "Kings", "Aces"];

function score(category: Category, ranks: number[]): number {
  let s = category;
  for (let i = 0; i < 5; i++) s = s * 16 + (ranks[i] ?? 0);
  return s;
}

/** Highest straight in a 13-bit rank mask; returns top rank index or -1. Handles the wheel. */
function straightHigh(mask: number): number {
  for (let high = 12; high >= 4; high--) {
    const need = 0b11111 << (high - 4);
    if ((mask & need) === need) return high;
  }
  const wheel = (1 << 12) | 0b1111; // A,2,3,4,5
  return (mask & wheel) === wheel ? 3 : -1;
}

function straightRanks(high: number): number[] {
  return high === 3 ? [3, 2, 1, 0, 12] : [high, high - 1, high - 2, high - 3, high - 4];
}

/** Pick concrete cards for a list of ranks (each rank consumed once per occurrence). */
function pickCards(cards: Card[], ranks: number[], suit?: Suit): Card[] {
  const pool = cards.filter((c) => !suit || suitOf(c) === suit);
  const used = new Set<Card>();
  return ranks.map((r) => {
    const c = pool.find((x) => rankIndex(x) === r && !used.has(x));
    if (!c) throw new Error("evaluator: could not pick card");
    used.add(c);
    return c;
  });
}

export function evaluate(cards: Card[]): HandValue {
  if (cards.length < 5 || cards.length > 7) throw new Error(`evaluate needs 5–7 cards, got ${cards.length}`);
  if (new Set(cards).size !== cards.length) throw new Error("evaluate: duplicate cards");

  const counts = new Array<number>(13).fill(0);
  const suitMasks: Record<Suit, number> = { c: 0, d: 0, h: 0, s: 0 };
  const suitCounts: Record<Suit, number> = { c: 0, d: 0, h: 0, s: 0 };
  let mask = 0;
  for (const c of cards) {
    const r = rankIndex(c);
    const s = suitOf(c);
    counts[r]++;
    suitMasks[s] |= 1 << r;
    suitCounts[s]++;
    mask |= 1 << r;
  }

  const flushSuit = (Object.keys(suitCounts) as Suit[]).find((s) => suitCounts[s] >= 5);

  const make = (category: Category, ranks: number[], best5: Card[], description: string): HandValue => ({
    score: score(category, ranks),
    category,
    ranks,
    description,
    best5,
  });

  // Straight flush
  if (flushSuit) {
    const sfHigh = straightHigh(suitMasks[flushSuit]);
    if (sfHigh >= 0) {
      const r = straightRanks(sfHigh);
      const desc = sfHigh === 12 ? "Royal Flush" : `Straight Flush, ${RANK_NAMES[sfHigh]} high`;
      return make(Category.StraightFlush, [sfHigh], pickCards(cards, r, flushSuit), desc);
    }
  }

  const byCount = (n: number) => {
    const out: number[] = [];
    for (let r = 12; r >= 0; r--) if (counts[r] === n) out.push(r);
    return out;
  };
  const quads = byCount(4);
  const trips = byCount(3);
  const pairs = byCount(2);
  const kickers = (exclude: number[], n: number) => {
    const out: number[] = [];
    for (let r = 12; r >= 0 && out.length < n; r--) if (counts[r] > 0 && !exclude.includes(r)) out.push(r);
    return out;
  };

  if (quads.length) {
    const q = quads[0];
    const [k] = kickers([q], 1);
    return make(Category.Quads, [q, k], pickCards(cards, [q, q, q, q, k]), `Four of a Kind, ${RANK_PLURALS[q]}`);
  }

  if (trips.length && (trips.length > 1 || pairs.length)) {
    const t = trips[0];
    const p = Math.max(trips[1] ?? -1, pairs[0] ?? -1);
    return make(
      Category.FullHouse,
      [t, p],
      pickCards(cards, [t, t, t, p, p]),
      `Full House, ${RANK_PLURALS[t]} full of ${RANK_PLURALS[p]}`,
    );
  }

  if (flushSuit) {
    const r: number[] = [];
    for (let i = 12; i >= 0 && r.length < 5; i--) if (suitMasks[flushSuit] & (1 << i)) r.push(i);
    return make(Category.Flush, r, pickCards(cards, r, flushSuit), `Flush, ${RANK_NAMES[r[0]]} high`);
  }

  const sHigh = straightHigh(mask);
  if (sHigh >= 0) {
    return make(Category.Straight, [sHigh], pickCards(cards, straightRanks(sHigh)), `Straight, ${RANK_NAMES[sHigh]} high`);
  }

  if (trips.length) {
    const t = trips[0];
    const k = kickers([t], 2);
    return make(Category.Trips, [t, ...k], pickCards(cards, [t, t, t, ...k]), `Three of a Kind, ${RANK_PLURALS[t]}`);
  }

  if (pairs.length >= 2) {
    const [a, b] = pairs;
    const k = kickers([a, b], 1);
    return make(
      Category.TwoPair,
      [a, b, ...k],
      pickCards(cards, [a, a, b, b, ...k]),
      `Two Pair, ${RANK_PLURALS[a]} and ${RANK_PLURALS[b]}`,
    );
  }

  if (pairs.length === 1) {
    const p = pairs[0];
    const k = kickers([p], 3);
    return make(Category.Pair, [p, ...k], pickCards(cards, [p, p, ...k]), `Pair of ${RANK_PLURALS[p]}`);
  }

  const k = kickers([], 5);
  return make(Category.HighCard, k, pickCards(cards, k), `${RANK_NAMES[k[0]]} high`);
}

/** Compare two hands: positive if a wins, negative if b wins, 0 if tied. */
export function compareHands(a: Card[], b: Card[]): number {
  return evaluate(a).score - evaluate(b).score;
}
