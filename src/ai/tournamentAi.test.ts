import { describe, expect, it } from "vitest";
import { applyAction, publicView, startHand } from "@/engine/game";
import type { HandState } from "@/engine/types";
import { riggedDeck } from "@/test/rig";
import { reviewHand } from "./coach";
import { createRangeBot } from "./rangeBot";

// 6-handed, button = seat 0. Deal order: p1 (SB), p2 (BB), p3, p4, p5, p0 (BTN).
function shortStacked(heroOnButton: string, btnStack: number): HandState {
  return startHand(
    {
      matchSeed: "t",
      handNumber: 1,
      smallBlind: 100,
      bigBlind: 200,
      ante: 200,
      buttonIndex: 0,
      players: Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, stack: i === 0 ? btnStack : 20000 })),
    },
    { deck: riggedDeck(["2c 3d", "4c 5d", "7h 2s", "8h 3s", "9d 4h", heroOnButton], "Kd Qh Js 2h 3h") },
  );
}

function foldToButton(s: HandState) {
  // UTG (p3), HJ (p4), CO (p5) fold.
  for (let i = 0; i < 3; i++) s = applyAction(s, { type: "fold" });
  return s;
}

const actionsFor = (s: HandState, id: string, runs = 30) =>
  Array.from({ length: runs }, (_, i) => createRangeBot(undefined, `x${i}`).decide(publicView(s, id)).action);

describe("tournament play", () => {
  it("short stacks push or fold, never min-raise", () => {
    for (const hand of ["Ah 9c", "7c 6c", "Ks Td", "9s 2d"]) {
      const s = foldToButton(shortStacked(hand, 1800)); // 9 BB
      for (const a of actionsFor(s, "p0", 10)) {
        expect(["fold", "raise"]).toContain(a.type);
        if (a.type === "raise") expect(a.to).toBe(1800);
      }
    }
    const strong = actionsFor(foldToButton(shortStacked("Ah 9c", 1800)), "p0");
    expect(strong.every((a) => a.type === "raise")).toBe(true);
    const trash = actionsFor(foldToButton(shortStacked("9s 2d", 1800)), "p0");
    expect(trash.every((a) => a.type === "fold")).toBe(true);
  });

  it("bubble pressure makes calling a shove tighter", () => {
    // Button shoves 9 BB; SB (p1) holds a marginal calling hand.
    let s = startHand(
      {
        matchSeed: "t", handNumber: 1, smallBlind: 100, bigBlind: 200, ante: 200, buttonIndex: 0,
        players: Array.from({ length: 6 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, stack: i === 0 ? 1800 : 6000 })),
      },
      { deck: riggedDeck(["Ac 7d", "4c 5d", "7h 2s", "8h 3s", "9d 4h", "Kh Qc"], "Kd Qh Js 2h 3h") },
    );
    s = foldToButton(s);
    s = applyAction(s, { type: "raise", to: 1800 });
    const calls = (bf: number) =>
      Array.from({ length: 30 }, (_, i) => createRangeBot(undefined, `y${i}`).decide(publicView(s, "p1"), [], bf).action.type === "call").filter(Boolean)
        .length;
    expect(calls(1)).toBeGreaterThan(calls(1.8));
    const t = createRangeBot(undefined, "z").decide(publicView(s, "p1"), [], 1.8).thought;
    expect(t.requiredEquity!).toBeGreaterThan(t.potOdds!);
  });

  it("coach flags min-raising a short stack and explains bubble pressure", () => {
    let s = foldToButton(shortStacked("Ah 9c", 1800));
    s = applyAction(s, { type: "raise", to: 400 }); // min-raise with 9 BB
    while (!s.isComplete) s = applyAction(s, s.toAct !== null && s.players[s.toAct].committedStreet < s.currentBet ? { type: "fold" } : { type: "check" });
    const r = reviewHand(s, "p0");
    const d = r.decisions[0];
    expect(d.best).toBe("All-in");
    expect(["small-mistake", "mistake"]).toContain(d.verdict);
    expect(d.note).toMatch(/push-or-fold/);
  });
});
