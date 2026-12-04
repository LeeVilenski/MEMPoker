import { describe, expect, it } from "vitest";
import { cardToInt } from "@/engine/fastEval";
import { COMBO_A, COMBO_B, COMBO_CLASS, NUM_COMBOS } from "./combos";
import { handVsRange, pickExamples, someoneBeatsYou } from "./handVsRange";

const ints = (s: string) => s.split(" ").map((c) => cardToInt(c as never));
const hero = (s: string) => ints(s) as [number, number];
const all = () => new Float64Array(NUM_COMBOS).fill(1);
/** A range of only the given hand classes, optionally filtered per combo. */
function only(classes: string[], keep: (a: number, b: number) => boolean = () => true): Float64Array {
  const w = new Float64Array(NUM_COMBOS);
  for (let i = 0; i < NUM_COMBOS; i++) if (classes.includes(COMBO_CLASS[i]) && keep(COMBO_A[i], COMBO_B[i])) w[i] = 1;
  return w;
}
const PRETTY = /[2-9AKQJ]|10/g;
const cardsIn = (example: string) => example.match(new RegExp(`(?:${PRETTY.source})[♣♦♥♠]`, "g")) ?? [];

describe("handVsRange", () => {
  const board = ints("Jh 8h 3c");
  const r = handVsRange(hero("As Jd"), board, all());

  it("splits the whole range into beats you / you beat / ties", () => {
    expect(r.beatsYou.share + r.youBeat.share + r.ties.share).toBeCloseTo(1, 6);
    // Top pair, best kicker beats most random hands.
    expect(r.youBeat.share).toBeGreaterThan(0.85);
    expect(r.ties.examples[0]).toMatch(/^A.J.$/);
  });

  it("names the hands that beat you: sets and two pair", () => {
    expect(r.beatsYou.examples.length).toBeGreaterThan(0);
    for (const ex of r.beatsYou.examples) expect(ex).toMatch(/^(J|8|3|K|Q|A)/);
  });

  it("never uses your cards or the board in an example", () => {
    const used = new Set(["A♠", "J♦", "J♥", "8♥", "3♣"]);
    const groups = [r.beatsYou, r.youBeat, r.ties, ...(r.catchUp ? [r.catchUp] : []), ...r.ladder];
    for (const g of groups) for (const ex of g.examples) for (const c of cardsIn(ex)) expect(used.has(c), `${ex} uses ${c}`).toBe(false);
  });

  it("finds draws that can catch up, with the board's suit", () => {
    const draws = handVsRange(hero("As Jd"), board, only(["KQs", "T9s"]));
    expect(draws.catchUp).toBeDefined();
    expect(draws.catchUp!.examples[0]).toContain("♥");
    expect(draws.catchUp!.outs).toBeGreaterThanOrEqual(8);
  });

  it("puts you on the ladder", () => {
    expect(r.yourRung).toBe("top-pair");
    expect(r.ladder.find((x) => x.you)?.key).toBe("top-pair");
    expect(r.ladder.reduce((a, x) => a + x.share, 0)).toBeCloseTo(1, 6);
    // Best hands first.
    expect(r.ladder.at(-1)!.key).toBe("nothing");
  });

  it("counts your outs when you're behind", () => {
    // K♥Q♥ against A-J with no hearts: 9 hearts, plus 3 Kings and 3 Queens (a bigger pair than their Jacks).
    const behind = handVsRange(hero("Kh Qh"), board, only(["AJo"], (a, b) => ((a / 13) | 0) !== 2 && ((b / 13) | 0) !== 2));
    expect(behind.beatsYou.share).toBe(1);
    expect(behind.yourOuts).toBe(15);
  });

  it("has no draws on the river", () => {
    const river = handVsRange(hero("As Jd"), ints("Jh 8h 3c 2d 5s"), all());
    expect(river.catchUp).toBeUndefined();
    expect(river.yourOuts).toBeUndefined();
  });
});

describe("pickExamples", () => {
  it("shows one combo per hand type, heaviest type first", () => {
    const w = only(["88", "KQs"]);
    for (let i = 0; i < NUM_COMBOS; i++) if (COMBO_CLASS[i] === "88") w[i] = 3;
    const combos = [...w.keys()].filter((i) => w[i] > 0);
    const ex = pickExamples(combos, w);
    expect(ex).toHaveLength(2);
    expect(ex[0]).toMatch(/^8.8.$/);
    expect(ex[1]).toMatch(/^K.Q.$/);
  });
});

describe("someoneBeatsYou", () => {
  it("adds up across opponents", () => {
    expect(someoneBeatsYou([0.2, 0.2, 0.2])).toBeCloseTo(0.488, 3);
    expect(someoneBeatsYou([])).toBe(0);
  });
});
