import { describe, expect, it } from "vitest";
import { applyAction, publicView, startHand } from "@/engine/game";
import type { HandState, PlayerAction } from "@/engine/types";
import { riggedDeck } from "@/test/rig";
import { PROFILES, type ProfileKey } from "./profiles";
import { createRangeBot } from "./rangeBot";
import { modelFromStats, trackHands } from "./tracker";

const play = (s: HandState, ...a: PlayerAction[]) => a.reduce((x, y) => applyAction(x, y), s);

// p0 = human on the button, p1 = bot in the BB facing a river bet.
function riverSpot(botCards: string, betTo: number): HandState {
  let s = startHand(
    {
      matchSeed: "p", handNumber: 1, smallBlind: 5, bigBlind: 10, buttonIndex: 0,
      players: [
        { id: "human", name: "You", stack: 2000, isHuman: true },
        { id: "bot", name: "Bot", stack: 2000 },
      ],
    },
    { deck: riggedDeck([botCards, "4d 3d"], "Ks 9d 4c 6h 2s") },
  );
  s = play(s, { type: "raise", to: 25 }, { type: "call" });
  s = play(s, { type: "check" }, { type: "bet", to: 30 }, { type: "call" });
  s = play(s, { type: "check" }, { type: "check" });
  return play(s, { type: "check" }, { type: "bet", to: betTo });
}

function rate(key: ProfileKey, s: HandState, type: PlayerAction["type"], runs = 40) {
  let n = 0;
  for (let i = 0; i < runs; i++) if (createRangeBot(PROFILES[key].profile, `r${i}`).decide(publicView(s, "bot")).action.type === type) n++;
  return n / runs;
}

describe("personalities", () => {
  it("rocks fold more than regs, stations fold less", () => {
    const spot = riverSpot("Qd 9c", 150);
    const rock = rate("rock", spot, "fold");
    const tag = rate("tag", spot, "fold");
    const station = rate("station", spot, "fold");
    expect(rock).toBeGreaterThanOrEqual(tag);
    expect(station).toBeLessThan(tag);
    expect(station).toBeLessThan(0.35);
  });

  it("maniacs bet the turn with air more than rocks", () => {
    // Bot (BB) to act first on the turn after check-calling the flop.
    let s = startHand(
      {
        matchSeed: "q", handNumber: 1, smallBlind: 5, bigBlind: 10, buttonIndex: 0,
        players: [
          { id: "human", name: "You", stack: 2000, isHuman: true },
          { id: "bot", name: "Bot", stack: 2000 },
        ],
      },
      { deck: riggedDeck(["Jh 3c", "Ac Ad"], "Ks 9d 4c 6h 2s") },
    );
    s = play(s, { type: "raise", to: 25 }, { type: "call" }, { type: "check" }, { type: "check" });
    const bets = (k: ProfileKey) => 1 - rate(k, s, "check");
    expect(bets("maniac")).toBeGreaterThan(bets("rock"));
  });
});

describe("tracker", () => {
  it("learns that a player is loose and bluffs, using only public info", () => {
    // Fake hands: player 'x' raises every hand and shows air after betting the river.
    const hands: HandState[] = [];
    for (let i = 0; i < 20; i++) {
      let s = startHand(
        {
          matchSeed: "t", handNumber: i + 1, smallBlind: 5, bigBlind: 10, buttonIndex: 0,
          players: [
            { id: "x", name: "X", stack: 2000 },
            { id: "y", name: "Y", stack: 2000 },
            { id: "z", name: "Z", stack: 2000 },
          ],
        },
        { deck: riggedDeck(["Kc Qc", "Ah Ad", "7c 2d"], "Ks 9d 4c 6h 3s") }, // deal order y, z, x
      );
      // x (BTN) raises, y (SB) folds, z (BB) calls; check down to river; x bets, z calls.
      s = play(s, { type: "raise", to: 30 }, { type: "fold" }, { type: "call" });
      s = play(s, { type: "check" }, { type: "check" }, { type: "check" }, { type: "check" });
      s = play(s, { type: "check" }, { type: "bet", to: 40 }, { type: "call" });
      hands.push(s);
    }
    const stats = trackHands(hands);
    expect(stats.x.vpip).toBe(20);
    expect(stats.x.riverAggroShowdowns).toBe(20);
    expect(stats.x.riverBluffsShown).toBe(20);
    const m = modelFromStats(stats.x, 3);
    expect(m.looseness).toBeGreaterThan(1.5);
    expect(m.bluffiness).toBeGreaterThan(1.5);
    // y always folded preflop: tight, and its cards were never shown.
    expect(stats.y.riverAggroShowdowns).toBe(0);
    expect(modelFromStats(stats.y, 3).looseness).toBeLessThan(1);
  });
});
