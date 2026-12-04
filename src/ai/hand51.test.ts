import { describe, expect, it } from "vitest";
import { applyAction, startHand } from "@/engine/game";
import type { HandState, PlayerAction } from "@/engine/types";
import { riggedDeck } from "@/test/rig";
import { reviewHand } from "./coach";

const play = (s: HandState, ...a: PlayerAction[]) => a.reduce((x, y) => applyAction(x, y), s);

// Seven-handed: one short stack shoves, the button calls, and you (big blind) raise.
function hand51(): HandState {
  let s = startHand(
    {
      matchSeed: "h51", handNumber: 51, smallBlind: 300, bigBlind: 600, ante: 600, buttonIndex: 3,
      players: [
        { id: "mo", name: "Mo", stack: 71250 },
        { id: "uma", name: "Uma", stack: 5000 },
        { id: "vik", name: "Vik", stack: 62350 },
        { id: "carlos", name: "Carlos", stack: 99925 },
        { id: "arjun", name: "Arjun", stack: 15125 },
        { id: "human", name: "You", stack: 21500, isHuman: true },
        { id: "ziggy", name: "Ziggy", stack: 44850 },
      ],
    },
    // Deal order starts left of the button: Arjun, you, Ziggy, Mo, Uma, Vik, Carlos.
    { deck: riggedDeck(["2c 7d", "Ts Th", "4h 2d", "6d 2s", "9c Ks", "3h 4c", "Ah 7h"], "8s 3s Ac 9d 5c") },
  );
  s = play(s, { type: "fold" }, { type: "fold" }, { type: "raise", to: 5000 }, { type: "fold" }, { type: "call" }, { type: "fold" });
  s = play(s, { type: "raise", to: 9400 }, { type: "call" });
  s = play(s, { type: "check" }, { type: "bet", to: 12300 }, { type: "call" });
  return s;
}

describe("hand 51: you raise behind an all-in, then call off on an ace-high flop", () => {
  const [raise, check, call] = reviewHand(hand51(), "human", {}, 1.05).decisions;

  it("knows the all-in player can't fold to a raise", () => {
    const m = raise.coaching!.maths!;
    expect(m).not.toMatch(/have to fold/);
    expect(m).toMatch(/Uma is all-in and can't fold, so raising 8,800 can only push Carlos out/);
    expect(m).toMatch(/against Uma alone/);
    // Isolating a short all-in with tens is fine.
    expect(raise.verdict).not.toMatch(/mistake/);
  });

  it("shows each opponent's own range, so Carlos's flop bet shows up", () => {
    for (const d of [raise, check, call]) {
      expect(d.note).toMatch(/Uma's range \(all-in\) looked like/);
      expect(d.note).toMatch(/Carlos's range looked like/);
    }
    const carlos = (d: typeof call) => d.thought.reads.find((r) => r.name === "Carlos")!.breakdown;
    expect(carlos(call)).not.toEqual(carlos(check));
    expect(call.coaching!.table).toMatch(/^Carlos bet half the pot on the flop/);
  });

  it("splits the call into the main pot and Carlos's side pot", () => {
    const pots = call.thought.pots!;
    expect(pots.map((p) => [p.amount, p.against])).toEqual([
      [15900, ["Uma", "Carlos"]],
      [31800, ["Carlos"]],
    ]);
    // Beating Carlos alone is easier than beating both.
    expect(pots[1].equity).toBeGreaterThan(pots[0].equity);
    expect(call.coaching!.you).toMatch(/The side pot \(31,800\) needs only beating Carlos/);
    expect(call.coaching!.maths).toMatch(/Calling 11,500 plays for 2 pots worth 47,700/);
    // Roughly break-even, not a big mistake.
    expect(call.evLoss / 600).toBeLessThan(3);
  });
});
