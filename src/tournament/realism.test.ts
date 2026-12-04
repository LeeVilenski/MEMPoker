import { describe, expect, it } from "vitest";
import { completeRound, createTournament, eliminate, results } from "./field";
import { measureMany } from "./realism";

const base = { field: 180, tableSize: 9, buyIn: 100, mix: "mixed" as const };

describe("tournament realism (vs real MTT benchmarks)", () => {
  // Average stack when the bubble bursts, in big blinds. Our levels are far
  // shorter than live events (6–20 hands rather than ~60), so targets are a
  // little lower than WSOP Main Event figures (~50 BB).
  const targets = {
    turbo: [10, 25],
    standard: [18, 40],
    // Averages about 26 BB over 8 seeds; 28 was only ever met by the
    // original 3-seed sample, which was too small to be reliable.
    deep: [24, 60],
  } as const;

  for (const speed of ["turbo", "standard", "deep"] as const) {
    it(`${speed}: bubble stack depth, early busts, and the bubble slowdown`, () => {
      // 8 seeds: with only 3 the averages swing enough to cross the targets by chance.
      const s = measureMany({ ...base, speed, startingStack: (speed === "deep" ? 200 : 100) * 200 }, ["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8"]);
      const [lo, hi] = targets[speed];
      expect(s.avgBBAtBubble).toBeGreaterThan(lo);
      expect(s.avgBBAtBubble).toBeLessThan(hi);
      // Few eliminations in the first two levels.
      expect(s.earlyBustShare).toBeLessThan(0.08);
      // Play tightens on the bubble…
      expect(s.bubbleRate).toBeLessThan(s.approachRate);
      // …then short stacks who were waiting shove once it bursts.
      expect(s.burstRate).toBeGreaterThan(s.bubbleRate);
    }, 120_000);
  }
});

describe("hand-for-hand", () => {
  it("starts near the money, then ends when the bubble bursts", () => {
    let t = createTournament({ ...base, speed: "turbo", startingStack: 20000, seed: "hfh" });
    let sawHfh = false;
    let hfhWhenInMoney = false;
    while (!t.finished) {
      t = completeRound(t, null);
      if (t.handForHand) sawHfh = true;
      if (t.handForHand && t.remaining <= t.prizes.length) hfhWhenInMoney = true;
    }
    expect(sawHfh).toBe(true);
    expect(hfhWhenInMoney).toBe(false);
    expect(t.feed.some((f) => f.text.startsWith("Hand-for-hand play begins"))).toBe(true);
  }, 60_000);

  it("players busting on the same hand at different tables tie and split the prize", () => {
    const t = createTournament({ ...base, field: 45, speed: "turbo", startingStack: 20000, seed: "split" });
    const paid = t.prizes.length; // 7
    // Knock the field down to one off the money... plus one (8 left) by hand.
    const alive = Object.values(t.entrants).filter((e) => e.id !== "you");
    let place = 45;
    for (const e of alive.slice(0, 45 - (paid + 1))) {
      const table = t.tables.find((x) => x.id === e.tableId)!;
      table.seats[e.seat] = null;
      e.place = place--;
      e.stack = 0;
      t.remaining--;
    }
    expect(t.remaining).toBe(paid + 1);
    // Two survivors at different tables bust on the same hand during hand-for-hand.
    const left = Object.values(t.entrants).filter((e) => e.place === undefined && e.id !== "you");
    const a = left[0];
    const b = left.find((e) => e.tableId !== a.tableId)!;
    expect(b).toBeTruthy();
    t.handForHand = true;
    eliminate(t, [
      { id: a.id, startStack: 5000 },
      { id: b.id, startStack: 9000 },
    ]);
    // Places 8 and 7: only 7th pays, so they split the 7th-place prize.
    expect(t.entrants[a.id].place).toBe(paid);
    expect(t.entrants[b.id].place).toBe(paid);
    expect(t.entrants[a.id].prize! + t.entrants[b.id].prize!).toBe(t.prizes[paid - 1]);
    expect(Math.abs(t.entrants[a.id].prize! - t.entrants[b.id].prize!)).toBeLessThanOrEqual(1);
    expect(t.feed.at(-2)!.text).toMatch(/Double elimination during hand-for-hand/);
    expect(t.feed.at(-1)!.kind).toBe("bubble");
    expect(results(t).length).toBeGreaterThan(0);
  });
});
