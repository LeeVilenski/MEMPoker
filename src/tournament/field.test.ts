import { describe, expect, it } from "vitest";
import { balance, completeRound, createTournament, results, simulateToEnd, standings, totalChips, type TournamentState } from "./field";
import { createRng } from "@/engine/cards";

const cfg = (field: number, tableSize = 9, speed: "turbo" | "standard" | "deep" = "turbo") => ({
  field,
  tableSize,
  startingStack: 20000,
  speed,
  buyIn: 1000,
  mix: "mixed" as const,
  seed: `seed-${field}`,
});

function chipsInPlay(t: TournamentState) {
  return Object.values(t.entrants).reduce((s, e) => s + (e.place === undefined || e.place === 1 ? e.stack : 0), 0);
}

describe("tournament field", () => {
  it("seats everyone evenly", () => {
    const t = createTournament(cfg(100));
    expect(t.tables.length).toBe(12);
    const counts = t.tables.map((x) => x.seats.filter(Boolean).length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(100);
  });

  it("plays a 180-player field to a winner with chips and places conserved", () => {
    let t = createTournament(cfg(180));
    for (let i = 0; i < 40; i++) {
      t = completeRound(t, null);
      expect(chipsInPlay(t)).toBe(totalChips(t));
      const counts = t.tables.map((x) => x.seats.filter(Boolean).length);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
      expect(counts.reduce((a, b) => a + b, 0)).toBe(t.remaining);
    }
    t = simulateToEnd(t);
    expect(t.finished).toBe(true);
    const r = results(t);
    // Every player placed; ties (hand-for-hand) share a place, like "competition ranking".
    expect(r.length).toBe(180);
    r.forEach((e, i) => {
      expect(e.place).toBeLessThanOrEqual(i + 1);
      if (i) expect(e.place).toBeGreaterThanOrEqual(r[i - 1].place!);
    });
    expect(r[0].place).toBe(1);
    expect(r.reduce((s, e) => s + (e.prize ?? 0), 0)).toBe(180 * 1000);
    expect(r[0].stack).toBe(totalChips(t));
    expect(t.tables.length).toBe(1);
    expect(t.feed.some((f) => f.kind === "bubble")).toBe(true);
    // A turbo with 180 players should take a sensible number of hands.
    expect(t.round).toBeGreaterThan(60);
    expect(t.round).toBeLessThan(700);
  }, 60_000);

  it("never moves the hero when balancing, and keeps the hero's table to the end", () => {
    const t = createTournament(cfg(60));
    const heroTableId = t.entrants.you.tableId;
    // Knock out most of the field by hand.
    const rng = createRng("b");
    const others = standings(t).filter((e) => e.id !== "you");
    for (const e of others.slice(0, 50)) {
      const table = t.tables.find((x) => x.id === e.tableId)!;
      table.seats[e.seat] = null;
      e.place = 99;
      t.remaining--;
    }
    balance(t, rng);
    expect(t.tables.length).toBe(Math.ceil(t.remaining / 9));
    expect(t.entrants.you.tableId).toBe(heroTableId);
  });

  it("simulates a big field quickly", () => {
    let t = createTournament(cfg(1000));
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) t = completeRound(t, null);
    const perRound = (performance.now() - t0) / 5;
    expect(perRound).toBeLessThan(400);
  }, 60_000);
});

describe("entrant names", () => {
  it("gives every player in the biggest field a unique, number-free name", () => {
    const t = createTournament(cfg(10000));
    const names = Object.values(t.entrants).map((e) => e.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).not.toMatch(/\d/);
  });

  it("uses first names only in small fields", () => {
    const t = createTournament(cfg(9));
    for (const e of Object.values(t.entrants)) expect(e.name).toMatch(/^[A-Z][a-z]+$/);
  });
});
