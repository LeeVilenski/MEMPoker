import { describe, expect, it } from "vitest";
import { applyAction, publicView, startHand } from "@/engine/game";
import { createMatch, dealNextHand, recordHand } from "@/engine/match";
import type { HandState, PlayerAction } from "@/engine/types";
import { riggedDeck } from "@/test/rig";
import { createRangeBot } from "./rangeBot";
import { readRanges } from "./reader";

// Heads-up: p0 = human on the button, p1 = bot in the big blind.
// Deal order from left of button: p1 first, then p0.
function headsUp(botCards: string, humanCards: string, board: string): HandState {
  return startHand(
    {
      matchSeed: "x",
      handNumber: 1,
      smallBlind: 5,
      bigBlind: 10,
      buttonIndex: 0,
      players: [
        { id: "human", name: "You", stack: 2000, isHuman: true },
        { id: "bot", name: "Bot", stack: 2000 },
      ],
    },
    { deck: riggedDeck([botCards, humanCards], board) },
  );
}

const play = (s: HandState, ...a: PlayerAction[]) => a.reduce((x, y) => applyAction(x, y), s);

/** Line: human opens, bot calls; flop bot checks, human bets 30, bot calls; turn check-check; river bot checks. */
function toRiverDecision(botCards: string, riverBetTo: number): HandState {
  let s = headsUp(botCards, "4d 3d", "Ks 9d 4c 6h 2s");
  s = play(s, { type: "raise", to: 25 }, { type: "call" }); // pot 50
  s = play(s, { type: "check" }, { type: "bet", to: 30 }, { type: "call" }); // pot 110
  s = play(s, { type: "check" }, { type: "check" });
  s = play(s, { type: "check" }, { type: "bet", to: riverBetTo });
  return s;
}

function foldRate(s: HandState, runs = 40): number {
  let folds = 0;
  for (let i = 0; i < runs; i++) {
    const bot = createRangeBot(undefined, `seed-${i}`);
    if (bot.decide(publicView(s, "bot")).action.type === "fold") folds++;
  }
  return folds / runs;
}

describe("range bot: can be bluffed, but not blindly", () => {
  it("folds a medium hand more often to a big bet than a small one", () => {
    const small = foldRate(toRiverDecision("Qd 9c", 40)); // ~36% pot
    const big = foldRate(toRiverDecision("Qd 9c", 220)); // ~2x pot
    expect(big).toBeGreaterThan(small);
    expect(big).toBeGreaterThan(0.5);
    expect(small).toBeLessThan(0.5);
  });

  it("never folds a very strong hand to a big bet", () => {
    expect(foldRate(toRiverDecision("Kd Kh", 220))).toBe(0);
  });

  it("folds air to a bet", () => {
    expect(foldRate(toRiverDecision("Jh Th", 60))).toBeGreaterThan(0.8);
  });
});

describe("range reader", () => {
  it("narrows your range more after a 3-bet than after a call", () => {
    // Bot on the button opens; human (BB) either calls or 3-bets.
    const base = () =>
      startHand(
        {
          matchSeed: "y",
          handNumber: 1,
          smallBlind: 5,
          bigBlind: 10,
          buttonIndex: 0,
          players: [
            { id: "bot", name: "Bot", stack: 2000 },
            { id: "human", name: "You", stack: 2000, isHuman: true },
          ],
        },
        { deck: riggedDeck(["7c 2d", "Ah Kh"], "Qs 8d 3c 5h 9s") },
      );
    const called = play(base(), { type: "raise", to: 25 }, { type: "call" });
    const threeBet = play(base(), { type: "raise", to: 25 }, { type: "raise", to: 90 });
    const wCall = readRanges(publicView(called, "bot"))[0].steps.at(-1)!.width;
    const w3 = readRanges(publicView(threeBet, "bot"))[0].steps.at(-1)!.width;
    expect(w3).toBeLessThan(wCall);
    expect(w3).toBeLessThan(0.25);
    expect(wCall).toBeGreaterThan(0.4);
  });
});

describe("range bot: self-play", () => {
  it("makes only legal moves 9-handed and decides quickly", () => {
    const bots = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`b${i}`, createRangeBot(undefined, `s${i}`)]));
    let m = createMatch({
      players: Object.keys(bots).map((id) => ({ id, name: id, stack: 1000 })),
      smallBlind: 5,
      bigBlind: 10,
      seed: "nine",
    });
    let decisions = 0;
    const t0 = performance.now();
    while (!m.isOver && m.handNumber < 25) {
      const d = dealNextHand(m);
      m = d.match;
      let h = d.hand;
      while (!h.isComplete) {
        const id = h.players[h.toAct!].id;
        h = applyAction(h, bots[id].decide(publicView(h, id)).action);
        decisions++;
      }
      m = recordHand(m, h);
    }
    const ms = (performance.now() - t0) / decisions;
    expect(m.seats.reduce((t, s) => t + s.stack, 0)).toBe(9000);
    expect(ms).toBeLessThan(150);
  }, 60_000);
});
