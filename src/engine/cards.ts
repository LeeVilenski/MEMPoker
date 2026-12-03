/**
 * Cards, deck and a seeded (provably fair) shuffle.
 *
 * A card is a two-character string: rank then suit, e.g. "As", "Td", "2c".
 */

export const RANKS = "23456789TJQKA" as const;
export const SUITS = "cdhs" as const;

export type Rank = (typeof RANKS)[number];
export type Suit = (typeof SUITS)[number];
export type Card = `${Rank}${Suit}`;

/** 0 = deuce … 12 = ace */
export function rankIndex(card: Card): number {
  return RANKS.indexOf(card[0] as Rank);
}

export function suitOf(card: Card): Suit {
  return card[1] as Suit;
}

export function fullDeck(): Card[] {
  const deck: Card[] = [];
  for (const s of SUITS) for (const r of RANKS) deck.push(`${r}${s}` as Card);
  return deck;
}

export function isCard(s: string): s is Card {
  return s.length === 2 && RANKS.includes(s[0] as Rank) && SUITS.includes(s[1] as Suit);
}

export function parseCards(s: string): Card[] {
  const parts = s.trim().split(/\s+/).filter(Boolean);
  for (const p of parts) if (!isCard(p)) throw new Error(`Invalid card: ${p}`);
  return parts as Card[];
}

const SUIT_SYMBOL: Record<Suit, string> = { c: "♣", d: "♦", h: "♥", s: "♠" };

export function prettyCard(card: Card): string {
  const r = card[0] === "T" ? "10" : card[0];
  return `${r}${SUIT_SYMBOL[suitOf(card)]}`;
}

// ---------------------------------------------------------------------------
// Seeded RNG
// ---------------------------------------------------------------------------

/** xmur3 string hash → 32-bit seed generator. */
function xmur3(str: string): () => number {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^= h >>> 16) >>> 0;
  };
}

/** sfc32 PRNG. Returns floats in [0, 1). */
function sfc32(a: number, b: number, c: number, d: number): () => number {
  return () => {
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    let t = (a + b) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    d = (d + 1) | 0;
    t = (t + d) | 0;
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
}

export type Rng = () => number;

/** Deterministic RNG from any string seed. Same seed → same sequence. */
export function createRng(seed: string): Rng {
  const h = xmur3(seed);
  const rng = sfc32(h(), h(), h(), h());
  for (let i = 0; i < 15; i++) rng(); // warm up
  return rng;
}

/** Fisher–Yates shuffle using the given RNG. Does not mutate the input. */
export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** The deck for a given hand. Deterministic from (matchSeed, handNumber). */
export function deckForHand(matchSeed: string, handNumber: number): Card[] {
  return shuffle(fullDeck(), createRng(`${matchSeed}#hand-${handNumber}`));
}

/** A fresh random match seed (hex). Uses crypto when available. */
export function randomSeed(bytes = 16): string {
  const buf = new Uint8Array(bytes);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < bytes; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * SHA-256 commitment to a seed. Show this before the match; reveal the seed
 * afterwards so the player can verify the deal wasn't changed mid-match.
 */
export async function commitToSeed(seed: string): Promise<string> {
  const data = new TextEncoder().encode(seed);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
