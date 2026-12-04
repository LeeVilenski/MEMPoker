import { describe, expect, it } from "vitest";
import type { LogEntry } from "@/engine/types";
import { classifyPurpose, isPreflopAggressor } from "./betPurpose";

describe("classifyPurpose", () => {
  it("value: worse hands call", () => {
    const r = classifyPurpose({ action: "bet", street: "turn", equity: 0.75, equityWhenCalled: 0.65, amount: 50, pot: 100 });
    expect(r.purpose).toBe("value");
    expect(r.reason).toContain("worse hands will call");
  });

  it("value with draws around also charges them", () => {
    const r = classifyPurpose({ action: "bet", street: "flop", equity: 0.7, equityWhenCalled: 0.6, catchUpShare: 0.3 });
    expect(r.reason).toContain("draws pay");
  });

  it("protection: ahead now, but the hands that call are mostly better or drawing", () => {
    expect(classifyPurpose({ action: "bet", street: "turn", equity: 0.55, equityWhenCalled: 0.4, catchUpShare: 0.3 }).purpose).toBe("protection");
  });

  it("bluff on the river, with how often it has to work", () => {
    const r = classifyPurpose({ action: "bet", street: "river", equity: 0.1, equityWhenCalled: 0.05, foldEquity: 0.45, amount: 50, pot: 100 });
    expect(r.purpose).toBe("bluff");
    expect(r.reason).toContain("half the pot has to work 1 time in 3");
  });

  it("semi-bluff with a real draw", () => {
    const r = classifyPurpose({ action: "bet", street: "flop", equity: 0.35, equityWhenCalled: 0.3, outs: 9 });
    expect(r.purpose).toBe("semi-bluff");
    expect(r.reason).toContain("9 outs");
  });

  it("c-bet after raising first, with what a small bet needs", () => {
    const r = classifyPurpose({ action: "bet", street: "flop", equity: 0.25, equityWhenCalled: 0.2, outs: 2, preflopAggressor: true, amount: 33, pot: 100 });
    expect(r.purpose).toBe("c-bet");
    expect(r.isCbet).toBe(true);
    expect(r.reason).toContain("only has to work 1 time in 4");
  });

  it("a value bet on the flop after raising first is still a c-bet", () => {
    const r = classifyPurpose({ action: "bet", street: "flop", equity: 0.8, equityWhenCalled: 0.7, preflopAggressor: true });
    expect(r.purpose).toBe("value");
    expect(r.isCbet).toBe(true);
    expect(r.reason).toContain("continuation bet");
  });

  it("calls: good and bad prices", () => {
    expect(classifyPurpose({ action: "call", street: "turn", equity: 0.3, amount: 50, pot: 150 }).purpose).toBe("good-price");
    const bad = classifyPurpose({ action: "call", street: "turn", equity: 0.15, amount: 50, pot: 150 });
    expect(bad.purpose).toBe("bad-price");
    expect(bad.reason).toContain("need to win 1 time in 4");
  });

  it("checks: trap, pot control, give up", () => {
    expect(classifyPurpose({ action: "check", street: "flop", equity: 0.85, betIntoCheck: 0.5, madeHand: true }).purpose).toBe("trap");
    expect(classifyPurpose({ action: "check", street: "river", equity: 0.5, madeHand: true }).purpose).toBe("pot-control");
    expect(classifyPurpose({ action: "check", street: "river", equity: 0.1 }).purpose).toBe("give-up");
  });
});

describe("isPreflopAggressor", () => {
  const act = (playerId: string, action: string, street = "preflop") => ({ kind: "action", street, playerId, action }) as unknown as LogEntry;
  it("is whoever raised last before the flop", () => {
    const log = [act("a", "raise"), act("b", "raise"), act("a", "call"), act("a", "bet", "flop")];
    expect(isPreflopAggressor(log, "b")).toBe(true);
    expect(isPreflopAggressor(log, "a")).toBe(false);
  });
});

describe("strong made hands", () => {
  it("calls a raise with a full house that's sometimes beaten a thin value bet, not a bluff", () => {
    const r = classifyPurpose({ action: "raise", street: "turn", equity: 0.35, equityWhenCalled: 0.35, foldEquity: 0.5, madeHand: true, amount: 8800, pot: 14000 });
    expect(r.purpose).toBe("value");
    expect(r.reason).toMatch(/thin one/);
  });

  it("checks to see a free card when behind but live, and gives up only when little helps", () => {
    expect(classifyPurpose({ action: "check", street: "flop", equity: 0.33, outs: 6, opponents: 2 }).purpose).toBe("free-card");
    expect(classifyPurpose({ action: "check", street: "flop", equity: 0.1, outs: 1 }).purpose).toBe("give-up");
  });
});

describe("when the raw odds and the advice disagree", () => {
  it("explains a fold that the raw chance would call", () => {
    const r = classifyPurpose({ action: "fold", street: "preflop", equity: 0.25, amount: 400, pot: 1500, best: true, outOfPosition: true });
    expect(r.reason).toMatch(/^On paper you win about 1 time in 4 and need 1 time in 5, but/);
    expect(r.reason).toMatch(/act first/);
  });

  it("explains a call that the raw chance would fold", () => {
    const r = classifyPurpose({ action: "call", street: "flop", equity: 0.2, amount: 400, pot: 1000, best: true });
    expect(r.purpose).toBe("good-price");
    expect(r.reason).toMatch(/win more on later streets/);
  });
});

describe("checking a very strong hand", () => {
  it("is a trap even when they rarely bet, and says so", () => {
    const r = classifyPurpose({ action: "check", street: "flop", equity: 0.85, betIntoCheck: 0.2, madeHand: true });
    expect(r.purpose).toBe("trap");
    expect(r.reason).toMatch(/only bet into a check about/);
  });
});
