import { describe, expect, it } from "vitest";
import { applyAction, startHand } from "@/engine/game";
import type { HandState, PlayerAction } from "@/engine/types";
import { riggedDeck } from "@/test/rig";
import { reviewHand } from "./coach";

const play = (s: HandState, ...a: PlayerAction[]) => a.reduce((x, y) => applyAction(x, y), s);

// p0 = bot on the button, p1 = human in the big blind. Deal order: p1, p0.
function riverFacingBet(heroCards: string, betTo: number, heroAction: PlayerAction): HandState {
  let s = startHand(
    {
      matchSeed: "c",
      handNumber: 1,
      smallBlind: 5,
      bigBlind: 10,
      buttonIndex: 0,
      players: [
        { id: "bot", name: "Bot", stack: 2000 },
        { id: "human", name: "You", stack: 2000, isHuman: true },
      ],
    },
    { deck: riggedDeck([heroCards, "Ac Qh"], "Ks 9d 4c 6h 2s") },
  );
  s = play(s, { type: "raise", to: 25 }, { type: "call" });
  s = play(s, { type: "check" }, { type: "bet", to: 30 }, { type: "call" });
  s = play(s, { type: "check" }, { type: "check" });
  s = play(s, { type: "check" }, { type: "bet", to: betTo }, heroAction);
  return s;
}

describe("coach", () => {
  it("flags hero-calling a big river bet with nothing", () => {
    const h = riverFacingBet("Jh Th", 200, { type: "call" });
    const r = reviewHand(h, "human");
    const river = r.decisions.at(-1)!;
    expect(river.street).toBe("river");
    expect(["small-mistake", "mistake"]).toContain(river.verdict);
    expect(river.best).toBe("Fold");
    expect(r.summary).toMatch(/Where it went wrong|You won this one, but/);
    expect(r.summary).toMatch(/Bot had/);
  });

  it("flags folding a very strong hand", () => {
    const h = riverFacingBet("Kd Kh", 200, { type: "fold" });
    const river = reviewHand(h, "human").decisions.at(-1)!;
    expect(river.verdict).toBe("mistake");
    expect(river.best).not.toBe("Fold");
  });

  it("approves a good fold", () => {
    const h = riverFacingBet("Jh Th", 200, { type: "fold" });
    const river = reviewHand(h, "human").decisions.at(-1)!;
    expect(river.verdict).toBe("good");
  });

  it("reviews every decision you made, including preflop", () => {
    const h = riverFacingBet("Qd 9c", 60, { type: "call" });
    const r = reviewHand(h, "human");
    expect(r.decisions.map((d) => d.street)).toEqual(["preflop", "flop", "flop", "turn", "river", "river"]);
    for (const d of r.decisions) expect(d.note.length).toBeGreaterThan(10);
  });
});
