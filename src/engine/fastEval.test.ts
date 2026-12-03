import { describe, expect, it } from "vitest";
import { createRng, fullDeck, shuffle } from "./cards";
import { evaluate } from "./evaluator";
import { cardToInt, intToCard, score } from "./fastEval";

describe("fast scorer", () => {
  it("round-trips card ints", () => {
    for (const c of fullDeck()) expect(intToCard(cardToInt(c))).toBe(c);
  });
  it("matches evaluate() on 50,000 random 5–7 card hands", () => {
    const rng = createRng("fast-eval");
    for (let i = 0; i < 50000; i++) {
      const n = 5 + (i % 3);
      const hand = shuffle(fullDeck(), rng).slice(0, n);
      expect(score(hand.map(cardToInt))).toBe(evaluate(hand).score);
    }
  });
});
