import { describe, expect, it } from "vitest";
import { createRng, deckForHand, fullDeck, parseCards, rankIndex, shuffle, suitOf, type Card } from "./cards";
import { Category, evaluate } from "./evaluator";

const ev = (s: string) => evaluate(parseCards(s));

describe("evaluate: categories", () => {
  const cases: [string, Category, string][] = [
    ["As Ks Qs Js Ts 2d 3c", Category.StraightFlush, "Royal Flush"],
    ["5h 4h 3h 2h Ah Kd Kc", Category.StraightFlush, "Straight Flush, Five high"],
    ["9c 9d 9h 9s Ad 2c 3c", Category.Quads, "Four of a Kind, Nines"],
    ["Kc Kd Kh 7s 7d 2c 3c", Category.FullHouse, "Full House, Kings full of Sevens"],
    ["Kc Kd Kh 7s 7d 7c 3c", Category.FullHouse, "Full House, Kings full of Sevens"],
    ["Ac 9c 7c 4c 2c Kd Kh", Category.Flush, "Flush, Ace high"],
    ["Ad 2c 3h 4s 5d Kd Kh", Category.Straight, "Straight, Five high"],
    ["Td Jc Qh Ks Ad 2d 2h", Category.Straight, "Straight, Ace high"],
    ["7d 7c 7h Ks 2d 4d 9h", Category.Trips, "Three of a Kind, Sevens"],
    ["7d 7c 4h 4s 2d 2h Ah", Category.TwoPair, "Two Pair, Sevens and Fours"],
    ["Jd Jc 4h 8s 2d 6h Ah", Category.Pair, "Pair of Jacks"],
    ["Kd Jc 4h 8s 2d 6h 9h", Category.HighCard, "King high"],
  ];
  for (const [cards, cat, desc] of cases) {
    it(desc, () => {
      const v = ev(cards);
      expect(v.category).toBe(cat);
      expect(v.description).toBe(desc);
      expect(v.best5).toHaveLength(5);
    });
  }
});

describe("evaluate: comparisons", () => {
  it("wheel loses to six-high straight", () => {
    expect(ev("Ad 2c 3h 4s 5d Jd Qh").score).toBeLessThan(ev("6d 2c 3h 4s 5d Jd Qh").score);
  });
  it("two pair uses best kicker incl. a third pair", () => {
    // KK 77 55 → K K 7 7 + 5 kicker vs A kicker
    expect(ev("Kd Kc 7h 7s 5d 5c 2h").score).toBeLessThan(ev("Kd Kc 7h 7s Ad 5c 2h").score);
    expect(ev("Kd Kc 7h 7s 5d 5c 2h").ranks).toEqual([11, 5, 3]);
  });
  it("board plays → exact tie", () => {
    const board = "As Ks Qs Js Ts";
    expect(ev(`${board} 2c 3d`).score).toBe(ev(`${board} 4h 5h`).score);
  });
  it("pair kickers decide", () => {
    expect(ev("Ad Ac Kh 8s 2d 3c 4h").score).toBeGreaterThan(ev("Ad Ac Qh Js 9d 3c 4h").score);
  });
  it("rejects duplicates", () => {
    expect(() => ev("As As Kd Qd Jd")).toThrow();
  });
});

// Independent, slow reference: best of all 5-card subsets using a naive scorer.
function naive5(c: Card[]): number {
  const r = c.map(rankIndex).sort((a, b) => b - a);
  const flush = new Set(c.map(suitOf)).size === 1;
  const uniq = [...new Set(r)];
  let straight = -1;
  if (uniq.length === 5 && r[0] - r[4] === 4) straight = r[0];
  if (uniq.length === 5 && r[0] === 12 && r[1] === 3) straight = 3;
  const cnt = new Map<number, number>();
  for (const x of r) cnt.set(x, (cnt.get(x) ?? 0) + 1);
  const groups = [...cnt.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
  const shape = groups.map((g) => g[1]).join("");
  const ordered = groups.map((g) => g[0]);
  let cat: number;
  let ranks: number[];
  if (straight >= 0 && flush) [cat, ranks] = [8, [straight]];
  else if (shape === "41") [cat, ranks] = [7, ordered];
  else if (shape === "32") [cat, ranks] = [6, ordered];
  else if (flush) [cat, ranks] = [5, r];
  else if (straight >= 0) [cat, ranks] = [4, [straight]];
  else if (shape === "311") [cat, ranks] = [3, ordered];
  else if (shape === "221") [cat, ranks] = [2, ordered];
  else if (shape === "2111") [cat, ranks] = [1, ordered];
  else [cat, ranks] = [0, r];
  let s = cat;
  for (let i = 0; i < 5; i++) s = s * 16 + (ranks[i] ?? 0);
  return s;
}

function naiveBest(cards: Card[]): number {
  let best = -1;
  const n = cards.length;
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++)
          for (let e = d + 1; e < n; e++) best = Math.max(best, naive5([cards[a], cards[b], cards[c], cards[d], cards[e]]));
  return best;
}

describe("evaluate: matches brute-force reference", () => {
  it("20,000 random 7-card hands", () => {
    const rng = createRng("evaluator-fuzz");
    for (let i = 0; i < 20000; i++) {
      const hand = shuffle(fullDeck(), rng).slice(0, 7);
      const v = evaluate(hand);
      expect(v.score).toBe(naiveBest(hand));
      expect(naive5(v.best5)).toBe(v.score);
    }
  });
});

describe("seeded deck", () => {
  it("is deterministic per seed and hand number", () => {
    expect(deckForHand("abc", 1)).toEqual(deckForHand("abc", 1));
    expect(deckForHand("abc", 1)).not.toEqual(deckForHand("abc", 2));
    expect(new Set(deckForHand("abc", 1)).size).toBe(52);
  });
});
