import { describe, expect, it } from "vitest";
import { applyAction, startHand } from "@/engine/game";
import { cardToInt } from "@/engine/fastEval";
import type { HandState, PlayerAction } from "@/engine/types";
import { riggedDeck } from "@/test/rig";
import { exportHandText } from "@/lib/export";
import { COMBO_INDEX } from "./combos";
import { reviewHand } from "./coach";
import { Bucket, describeHolding, strengthTable } from "./strength";

const play = (s: HandState, ...a: PlayerAction[]) => a.reduce((x, y) => applyAction(x, y), s);
const F: PlayerAction = { type: "fold" };
const C: PlayerAction = { type: "call" };
const K: PlayerAction = { type: "check" };
const B = (to: number): PlayerAction => ({ type: "bet", to });
const R = (to: number): PlayerAction => ({ type: "raise", to });
const ints = (s: string) => s.split(" ").map((c) => cardToInt(c as never));

/** You defend T♠2♠ in the big blind against a small-blind open, call two barrels, and bet when they check the river. */
function blindVsBlind(): HandState {
  const P = (id: string, name: string, stack: number) => ({ id, name, stack, isHuman: id === "me" });
  const players = [P("joy", "Joy Ortiz", 29500), P("chloe", "Chloe Lowe", 29900), P("wren", "Wren Flynn", 30500), P("ned", "Ned Ellis", 27900), P("me", "You", 30000), P("rae", "Rae Rowe", 32200), P("olu", "Olu Young", 30000), P("grace", "Grace Evans", 30000)];
  let s = startHand(
    { matchSeed: "h3", handNumber: 3, smallBlind: 100, bigBlind: 200, ante: 200, buttonIndex: 2, players },
    { deck: riggedDeck(["9h 8c", "2s Ts", "7c 2h", "6c 2c", "8d 3c", "9c 4h", "5d 4d", "3d 3h"], "As Jd Td Kh Kc") },
  );
  s = play(s, F, F, F, F, F, F, R(600), C);
  s = play(s, B(2100), C, B(4200), C);
  return play(s, K, B(10500), F);
}

describe("paired boards", () => {
  it("counts the board's pair plus one pair of your own as one pair, not two pair", () => {
    const board = ints("As Jd Td Kh Kc");
    const t = strengthTable(board);
    const tens = COMBO_INDEX[ints("Ts 2s")[0] * 52 + ints("Ts 2s")[1]];
    const ace = COMBO_INDEX[ints("Ah 5c")[0] * 52 + ints("Ah 5c")[1]];
    expect(t.bucket[tens]).toBe(Bucket.WeakPair);
    expect(t.bucket[ace]).toBe(Bucket.TopPair);
    expect(describeHolding(ints("Ts 2s"), board)).toBe("Pair of Tens, with the board's Kings");
  });
});

describe("betting a medium hand on the river", () => {
  const r = reviewHand(blindVsBlind(), "me");
  const river = r.decisions.at(-1)!;

  it("judges the bet by how often hands that beat you fold", () => {
    const bet = river.thought.options.find((o) => o.label === "Bet 10500")!;
    expect(bet.betterFoldRate).toBeGreaterThan(0);
    expect(bet.foldsWorse).toBeGreaterThan(bet.foldsBetter!);
    expect(river.coaching!.maths).toMatch(/The bet pays only if their better hands fold: it needs a better hand to fold about 3 times in 7/);
    expect(river.coaching!.tip).toMatch(/turns it into a bluff/);
  });

  it("reads a river check as weaker than the betting before it", () => {
    const turn = r.decisions.at(-2)!;
    const strong = (d: typeof river) => d.thought.reads[0].breakdown.find((b) => b.label === "two pair or better")!.share;
    expect(strong(river)).toBeLessThan(strong(turn));
  });
});

describe("what their betting said", () => {
  const h = blindVsBlind();
  const review = reviewHand(h, "me");

  it("tells each opponent's range step by step, with example hands", () => {
    const ned = review.ranges!.find((x) => x.name === "Ned Ellis")!;
    expect(ned.steps.map((s) => s.street)).toEqual(["preflop", "flop", "turn", "river"]);
    expect(ned.steps[0].summary).toMatch(/^About \d+% of hands: from AA down to hands like/);
    expect(ned.steps[2].summary).toMatch(/straights \d+% \(/);
  });

  it("includes how you looked to them, judged on the board at the time", () => {
    const you = review.ranges!.at(-1)!;
    expect(you.isYou).toBe(true);
    // Your preflop call is described as a preflop range, not with flop hands.
    expect(you.steps[0].summary).toMatch(/of hands: from/);
    expect(you.steps.at(-1)!.action).toMatch(/^Bet 10500/);
  });

  it("is in the text export", () => {
    const text = exportHandText(h, "me", review);
    expect(text).toMatch(/--- What their betting said \(likely ranges\) ---/);
    expect(text).toMatch(/Ned Ellis \(SB\):\n {2}Opened to 600 from SB: About/);
    expect(text).toMatch(/You, as the others saw you/);
  });
});
