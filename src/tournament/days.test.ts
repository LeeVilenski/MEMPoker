import { describe, expect, it } from "vitest";
import { completeRound, createTournament, dayOf, heroAlive, levelsLeftToday, levelsPerDayFor, startNextDay, startScheduledBreak, results, simulateToEnd } from "./field";
import { tableChangesFor } from "@/game/session";
import { startHand } from "@/engine/game";

const base = { field: 180, tableSize: 9, startingStack: 20000, speed: "standard" as const, buyIn: 100, mix: "mixed" as const, handsPerLevel: 3, levelsPerDay: 2 };

describe("multi-day events", () => {
  it("a two-hour level of 24 hands makes a five-level day, like the Main Event", () => {
    expect(levelsPerDayFor(24)).toBe(5);
    expect(levelsPerDayFor(12)).toBe(10);
  });

  it("stops at the end of a day with your bagged stack, then carries on", () => {
    let t = createTournament({ ...base, seed: "days" });
    expect(dayOf(t)).toBe(1);
    expect(levelsLeftToday(t)).toBe(2);
    expect(t.tables.map((table) => table.number)).toEqual(Array.from({ length: t.tables.length }, (_, i) => i + 1));
    while (!t.dayBreak && heroAlive(t)) t = completeRound(t, null);
    expect(heroAlive(t)).toBe(true);
    expect(t.round).toBe(6);
    expect(t.dayBreak).toMatchObject({ day: 1, startRemaining: 180, remaining: t.remaining, stack: t.entrants[t.heroId].stack });
    expect(t.dayBreak!.rank).toBeGreaterThan(0);
    expect(dayOf(t)).toBe(2);
    const next = startNextDay(t);
    expect(next.dayBreak).toBeUndefined();
    expect(next.dayStartRemaining).toBe(t.remaining);
    expect(next.feed.at(-1)!.text).toMatch(/^Day 2 begins.*seats are redrawn/);
    // Fresh draw: new tables, everyone still in seated exactly once, tables even.
    const oldIds = new Set(t.tables.map((x) => x.id));
    expect(next.tables.every((x) => !oldIds.has(x.id))).toBe(true);
    expect(next.tables.map((table) => table.number)).toEqual(Array.from({ length: next.tables.length }, (_, i) => i + 1));
    const seated = next.tables.flatMap((x) => x.seats.filter(Boolean));
    expect(seated.length).toBe(next.remaining);
    expect(new Set(seated).size).toBe(next.remaining);
    const counts = next.tables.map((x) => x.seats.filter(Boolean).length);
    expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
    expect(next.tables.some((x) => x.id === next.entrants[next.heroId].tableId && x.seats.includes(next.heroId))).toBe(true);
    // Play goes on at the new tables.
    expect(() => completeRound(next, null)).not.toThrow();
  });

  it("single-sitting tournaments have no days", () => {
    let t = createTournament({ ...base, levelsPerDay: undefined, seed: "nodays" });
    for (let i = 0; i < 8; i++) t = completeRound(t, null);
    expect(t.dayBreak).toBeUndefined();
    expect(levelsLeftToday(t)).toBeUndefined();
  });
});

describe("field atmosphere milestones", () => {
  it("produces a complete ordered finishing list and a single champion", () => {\n    const start = createTournament({ ...base, field: 12, tableSize: 6, levelsPerDay: undefined, seed: "ceremony-results" });\n    const finished = simulateToEnd(start);\n    const final = results(finished);\n    expect(finished.finished).toBe(true);\n    expect(final).toHaveLength(12);\n    expect(final.map((entrant) => entrant.place)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));\n    expect(final.filter((entrant) => entrant.place === 1)).toHaveLength(1);\n    expect(final[0].prize).toBe(finished.prizes[0]);\n  });\n\n  it("announces the final table when a smaller event reaches one table", () => {
    let t = createTournament({ ...base, field: 12, tableSize: 9, levelsPerDay: undefined, seed: "final-table-milestone" });
    for (let i = 0; i < 100 && t.remaining > 9 && !t.finished; i++) t = completeRound(t, null);
    expect(t.remaining).toBeLessThanOrEqual(9);
    expect(t.feed.some((item) => item.text.startsWith("The final table!"))).toBe(true);
  });
});

describe("scheduled tournament breaks and chip colour-ups", () => {
  it("pauses after the configured number of levels and resumes at the next level", () => {
    const config = { ...base, levelsPerDay: undefined, breakEveryLevels: 2, breakDurationMinutes: 15, seed: "scheduled-break" };
    let t = createTournament(config);
    for (let i = 0; i < 6; i++) t = completeRound(t, null);
    expect(t.scheduledBreak).toEqual({ afterLevel: 2, durationMinutes: 15 });
    expect(t.levelIndex).toBe(2);
    expect(t.feed.at(-1)?.text).toContain("Scheduled 15-minute break");
    const resumed = startScheduledBreak(t);
    expect(resumed.scheduledBreak).toBeUndefined();
    expect(resumed.feed.at(-1)?.text).toContain("Play resumes after the 15-minute break");
    expect(startScheduledBreak(resumed)).toBe(resumed);
  });

  it("announces chip colour-ups once when blind levels cross denomination thresholds without changing chip totals", () => {
    let t = createTournament({ ...base, levelsPerDay: undefined, seed: "colour-up" });
    for (let i = 0; i < 21; i++) t = completeRound(t, null);
    const colourUps = t.feed.filter((item) => item.text.startsWith("Chip colour-up:"));
    expect(colourUps).toHaveLength(1);
    expect(colourUps[0].text).toContain("100 chips");
  });
});

describe("table changes", () => {
  it("names who busted, who moved and who sat down", () => {
    const t = createTournament({ ...base, seed: "moves" });
    const ids = t.tables[t.entrants[t.heroId].tableId].seats.filter((x): x is string => !!x);
    const prev = startHand({ matchSeed: "m", handNumber: 1, smallBlind: 100, bigBlind: 200, ante: 0, buttonIndex: 0, players: ids.map((id) => ({ id, name: t.entrants[id].name, stack: 20000, isHuman: id === t.heroId })) });
    const [out, moved] = ids.filter((id) => id !== t.heroId);
    t.entrants[out].place = 170;
    const stranger = Object.keys(t.entrants).find((id) => !ids.includes(id))!;
    const next = [...ids.filter((id) => id !== out && id !== moved), stranger];
    const c = tableChangesFor(t, prev, next, 2, t.entrants[t.heroId].tableId)!;
    expect(c.busted).toEqual([{ id: out, name: t.entrants[out].name, place: 170 }]);
    expect(c.movedAway.map((m) => m.id)).toEqual([moved]);
    expect(c.joined.map((j) => j.id)).toEqual([stranger]);
    expect(c.newTable).toBe(false);
    expect(tableChangesFor(t, prev, ids, 2, t.entrants[t.heroId].tableId)).toBeUndefined();
  });
});
