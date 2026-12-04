import { describe, expect, it } from "vitest";
import { bluffNeeds, bluffSentence, callNeeds, fractionText, outsChance, outsSentence, potShare, priceSentence, rangeCutoff, startingRank, timesIn } from "./plain";
import { CLASS_PERCENTILE } from "./combos";

describe("pot shares", () => {
  it("names the usual sizes", () => {
    expect(potShare(50, 100)).toBe("half the pot");
    expect(potShare(300, 400)).toBe("three-quarters of the pot");
    expect(potShare(33, 100)).toBe("a third of the pot");
    expect(potShare(100, 100)).toBe("the size of the pot");
    expect(potShare(58, 100)).toBe("a bit more than half the pot");
    expect(potShare(10, 100)).toBe("less than a quarter of the pot");
    expect(potShare(58, 100, true)).toBe("58% pot");
    expect(potShare(50, 100, true)).toBe("½ pot");
  });
});

describe("fractions", () => {
  it.each([
    [0.25, "1 in 4"],
    [0.3, "3 in 10"],
    [3 / 7, "3 in 7"],
    [2 / 7, "2 in 7"],
    [0.4, "2 in 5"],
    [2 / 3, "2 in 3"],
    [1 / 6, "1 in 6"],
    [0.05, "1 in 20"],
  ])("%f → %s", (p, text) => expect(fractionText(p)).toBe(text));

  it("says time/times", () => {
    expect(timesIn(0.25)).toBe("1 time in 4");
    expect(timesIn(0.3)).toBe("3 times in 10");
  });
});

describe("prices", () => {
  // The standard pot-odds table from the plan.
  it.each([
    [0.25, "1 in 6", "1 in 5"],
    [1 / 3, "1 in 5", "1 in 4"],
    [0.5, "1 in 4", "1 in 3"],
    [0.75, "3 in 10", "3 in 7"],
    [1, "1 in 3", "1 in 2"],
    [2, "2 in 5", "2 in 3"],
  ])("a %f-pot bet: call needs %s, bluff needs %s", (size, call, bluff) => {
    const pot = 100;
    const bet = size * pot;
    expect(fractionText(callNeeds(bet, pot + bet))).toBe(call);
    expect(fractionText(bluffNeeds(bet, pot))).toBe(bluff);
  });

  it("writes the price as a sentence", () => {
    expect(priceSentence(200, 600, 200)).toBe("They bet half the pot. You call 200 to win 600, so you need to win 1 time in 4.");
    expect(bluffSentence(300, 400)).toBe("Betting 300 (three-quarters of the pot) has to make them fold 3 times in 7.");
  });
});

describe("outs", () => {
  it("uses real odds for flush and straight draws", () => {
    expect(outsChance(9, 3).next).toBeCloseTo(9 / 47, 6);
    expect(outsChance(9, 3).byRiver).toBeCloseTo(0.35, 2);
    expect(outsChance(8, 4).byRiver).toBeUndefined();
    expect(outsSentence(9, 3)).toBe("You have 9 outs: about 1 in 5 on the next card, 1 in 3 by the river.");
    expect(outsSentence(4, 5)).toBe("");
  });
});

describe("starting hand rank", () => {
  it("names the rank, not a percentile", () => {
    expect(startingRank("JJ", CLASS_PERCENTILE)).toBe("the 4th-best of the 169 starting hands (only A-A, K-K and Q-Q are better)");
    expect(startingRank("KK", CLASS_PERCENTILE)).toBe("the 2nd-best of the 169 starting hands (only A-A is better)");
    expect(startingRank("72o", CLASS_PERCENTILE)).toMatch(/bottom half/);
  });

  it("puts a seat's range on the same scale", () => {
    // The top 4 classes (AA-JJ) are 24 of 1,326 hands.
    expect(rangeCutoff(24 / 1326, CLASS_PERCENTILE)).toEqual({ count: 4, edge: "J-J" });
    const r = rangeCutoff(0.15, CLASS_PERCENTILE);
    expect(r.count).toBeGreaterThan(19);
  });
});
