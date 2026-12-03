import { describe, expect, it } from "vitest";
import { completeRound, createTournament, simulateToEnd } from "./field";
import { PRESETS } from "./presets";

const configFor = (id: string) => {
  const p = PRESETS.find((x) => x.id === id)!;
  return {
    field: p.field,
    tableSize: p.tableSize,
    startingStack: p.stackBB * 200,
    speed: "deep" as const,
    buyIn: p.buyIn,
    mix: p.mix,
    seed: `preset-${id}`,
    name: p.name,
    currency: p.currency,
    paid: p.paid,
    handsPerLevel: p.handsPerLevel,
  };
};

describe("event presets", () => {
  it("every preset builds a valid tournament with the right prize pool", () => {
    for (const p of PRESETS) {
      const t = createTournament(configFor(p.id));
      expect(t.remaining).toBe(p.field);
      expect(t.prizes.reduce((a, b) => a + b, 0)).toBe(p.field * p.buyIn);
      if (p.paid) expect(t.prizes.length).toBe(p.paid);
      const counts = t.tables.map((x) => x.seats.filter(Boolean).length);
      expect(Math.max(...counts)).toBeLessThanOrEqual(p.tableSize);
      expect(t.feed[0].text).toContain(p.name);
      expect(t.feed[0].text).toContain(p.currency);
    }
  });

  it("Main Event pays 1,383 places with a $15,000 min-cash, like the real thing", () => {
    const t = createTournament(configFor("wsop-main"));
    expect(t.prizes.length).toBe(1383);
    expect(t.prizes.at(-1)).toBe(15000);
    expect(t.prizes[0]).toBeGreaterThan(5_000_000);
  });

  it("the $250k Super High Roller plays to a winner with 9 paid", () => {
    let t = createTournament(configFor("shr-250k"));
    t = simulateToEnd(t);
    expect(t.finished).toBe(true);
    expect(t.prizes.length).toBe(9);
    // 8-handed tables: down to one table at 8 players
    expect(t.config.tableSize).toBe(8);
  }, 60_000);

  it("a 10,000-player field runs", () => {
    let t = createTournament({ ...configFor("wsop-main"), field: 10000, paid: undefined });
    t = completeRound(t, null);
    expect(t.remaining).toBeLessThanOrEqual(10000);
    expect(t.tables.length).toBe(Math.ceil(t.remaining / 9));
  }, 60_000);
});
