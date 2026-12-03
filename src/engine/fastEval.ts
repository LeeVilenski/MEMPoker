/**
 * Fast integer hand scorer for the AI's equity calculations.
 *
 * Cards are ints 0–51: index = suit * 13 + rank (rank 0 = deuce, 12 = ace;
 * suits in "cdhs" order). Scores match `evaluate().score` exactly.
 */
import { RANKS, SUITS, type Card } from "./cards";

export function cardToInt(c: Card): number {
  return SUITS.indexOf(c[1] as (typeof SUITS)[number]) * 13 + RANKS.indexOf(c[0] as (typeof RANKS)[number]);
}

export function intToCard(i: number): Card {
  return `${RANKS[i % 13]}${SUITS[(i / 13) | 0]}` as Card;
}

const counts = new Int8Array(13);
const suitMask = new Int32Array(4);
const suitCount = new Int8Array(4);

function straightHigh(mask: number): number {
  for (let high = 12; high >= 4; high--) {
    const need = 0b11111 << (high - 4);
    if ((mask & need) === need) return high;
  }
  return (mask & 0b1000000001111) === 0b1000000001111 ? 3 : -1;
}

/** Score 5–7 int cards. Higher is better. Not re-entrant (shared scratch buffers). */
export function score(cards: ArrayLike<number>, n = cards.length): number {
  counts.fill(0);
  suitMask.fill(0);
  suitCount.fill(0);
  let mask = 0;
  for (let i = 0; i < n; i++) {
    const c = cards[i];
    const r = c % 13;
    const s = (c / 13) | 0;
    counts[r]++;
    suitMask[s] |= 1 << r;
    suitCount[s]++;
    mask |= 1 << r;
  }
  let flush = -1;
  for (let s = 0; s < 4; s++) if (suitCount[s] >= 5) flush = s;

  if (flush >= 0) {
    const sf = straightHigh(suitMask[flush]);
    if (sf >= 0) return pack(8, sf, 0, 0, 0, 0);
  }

  let q = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
  for (let r = 12; r >= 0; r--) {
    const k = counts[r];
    if (k === 4) q = r;
    else if (k === 3) { if (t1 < 0) t1 = r; else if (t2 < 0) t2 = r; }
    else if (k === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
  }

  const kick = (ex1: number, ex2: number, need: number, out: number[]) => {
    for (let r = 12; r >= 0 && out.length < need; r--) if (counts[r] && r !== ex1 && r !== ex2) out.push(r);
    return out;
  };

  if (q >= 0) {
    const k = kick(q, -1, 1, []);
    return pack(7, q, k[0], 0, 0, 0);
  }
  if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) return pack(6, t1, Math.max(t2, p1), 0, 0, 0);
  if (flush >= 0) {
    const r: number[] = [];
    for (let i = 12; i >= 0 && r.length < 5; i--) if (suitMask[flush] & (1 << i)) r.push(i);
    return pack(5, r[0], r[1], r[2], r[3], r[4]);
  }
  const st = straightHigh(mask);
  if (st >= 0) return pack(4, st, 0, 0, 0, 0);
  if (t1 >= 0) {
    const k = kick(t1, -1, 2, []);
    return pack(3, t1, k[0], k[1], 0, 0);
  }
  if (p2 >= 0) {
    const k = kick(p1, p2, 1, []);
    return pack(2, p1, p2, k[0], 0, 0);
  }
  if (p1 >= 0) {
    const k = kick(p1, -1, 3, []);
    return pack(1, p1, k[0], k[1], k[2], 0);
  }
  const k = kick(-1, -1, 5, []);
  return pack(0, k[0], k[1], k[2], k[3], k[4]);
}

function pack(cat: number, a: number, b: number, c: number, d: number, e: number): number {
  return ((((cat * 16 + a) * 16 + b) * 16 + c) * 16 + d) * 16 + e;
}

/** Category (0–8) from a score. */
export const categoryOf = (s: number) => Math.floor(s / 16 ** 5);
