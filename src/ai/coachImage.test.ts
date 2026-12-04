import { describe, expect, it } from "vitest";
import { applyAction, publicView, startHand } from "@/engine/game";
import type { HandState, PlayerAction } from "@/engine/types";
import { riggedDeck } from "@/test/rig";
import { exportHandText } from "@/lib/export";
import { reviewHand } from "./coach";
import { drawHeavyBoard } from "./plainCoach";
import { createRangeBot, SOLID_REG } from "./rangeBot";

const play = (s: HandState, ...a: PlayerAction[]) => a.reduce((x, y) => applyAction(x, y), s);
const F: PlayerAction = { type: "fold" };
const C: PlayerAction = { type: "call" };
const K: PlayerAction = { type: "check" };
const B = (to: number): PlayerAction => ({ type: "bet", to });
const R = (to: number): PlayerAction => ({ type: "raise", to });

/**
 * Eight-handed, button on Vik. You're UTG+1. Deal order from the small blind:
 * Ned, Carlos, Arjun, you, Ziggy, Mo, Uma, Vik.
 */
function eightHanded(hero: string, board = "Js 3s 4d 7s 8h"): HandState {
  const P = (id: string, stack: number) => ({ id, name: id === "me" ? "You" : id, stack, isHuman: id === "me" });
  const players = [P("Mo", 67250), P("Uma", 33250), P("Vik", 60600), P("Ned", 45000), P("Carlos", 46750), P("Arjun", 17850), P("me", 19300), P("Ziggy", 30000)];
  return startHand(
    { matchSeed: "img", handNumber: 35, smallBlind: 200, bigBlind: 400, ante: 400, buttonIndex: 2, players },
    { deck: riggedDeck(["9c 2d", "Qc 8d", "7c 2h", hero, "6c 2s", "8c 3c", "Td 9h", "Kd 2c"], board) },
  );
}

describe("how you look", () => {
  it("a raise from an early seat makes your c-bet get more folds than the bare defence model predicts", () => {
    const atFlop = play(eightHanded("Ah 5h"), F, R(800), F, F, C, F, F, C, K);
    const view = publicView(atFlop, "me");
    const folds = (imageAware: boolean) =>
      createRangeBot(SOLID_REG, "x", () => ({}), { trapAware: true, imageAware })
        .decide(view, [1600], 1)
        .thought.options.find((o) => o.label === "Bet 1600")!.foldEquity!;
    expect(folds(true)).toBeGreaterThan(folds(false) + 0.05);
  });

  it("describes how your line looks, strong after an early raise and weak after a limp", () => {
    const raised = play(eightHanded("Ah 5h"), F, R(800), F, F, C, F, F, C, K, B(1600), F, F);
    const limped = play(eightHanded("Ah 5h"), F, C, F, F, C, F, F, K, K, B(1600), F, F);
    const r = reviewHand(raised, "me").decisions.at(-1)!;
    const l = reviewHand(limped, "me").decisions.at(-1)!;
    expect(r.thought.image!.edge).toBeGreaterThan(l.thought.image!.edge);
    expect(r.coaching!.image).toMatch(/raised first before the flop from an early seat/);
    expect(l.coaching!.image).toMatch(/just called the big blind/);
  });
});

describe("borderline opens", () => {
  it("counts a suited ace just outside the raw range as a good open, and says why", () => {
    const h = play(eightHanded("Ah 5h"), F, R(800), F, F, F, F, F, F);
    const d = reviewHand(h, "me").decisions[0];
    expect(d.verdict).toBe("good");
    expect(d.note).toMatch(/suited aces/);
    expect(d.coaching!.you).toMatch(/suited aces are worth raising/);
    expect(d.coaching!.tip).toMatch(/look strong/);
  });

  it("says raising and folding are about equal for an edge hand, instead of only 'raising is fine'", () => {
    const h = play(eightHanded("Qh Jd"), F, R(800), F, F, F, F, F, F);
    const d = reviewHand(h, "me").decisions[0];
    expect(d.verdict).toBe("close");
    expect(d.best).toBe("Raise or fold");
    expect(d.coaching!.headline).toMatch(/raising and folding are about equal/);
    expect(d.coaching!.you).not.toMatch(/not good enough/);
    expect(exportHandText(h, "me", reviewHand(h, "me"))).toMatch(/COACH: Close call \(better: Raise or fold\)/);
  });
});

describe("check-call traps", () => {
  // Heads-up: you're in the big blind with a set of kings on a dry K-9-4 board.
  function flop(heroCards: string, board: string, ...a: PlayerAction[]): HandState {
    const s = startHand(
      {
        matchSeed: "c", handNumber: 1, smallBlind: 5, bigBlind: 10, buttonIndex: 0,
        players: [{ id: "bot", name: "Sam", stack: 2000 }, { id: "human", name: "You", stack: 2000, isHuman: true }],
      },
      { deck: riggedDeck([heroCards, "Ac Qh"], board) },
    );
    return play(s, R(25), C, ...a);
  }

  it("treats check then call as a check-call plan and values the bluffs it keeps in", () => {
    const r = reviewHand(flop("Kd Kh", "Ks 9d 4c 6h 2s", K, B(30), C), "human");
    const [check, call] = r.decisions.slice(1);
    expect(check.plan).toBe("trap");
    expect(call.plan).toBe("check-call");
    expect(call.thought.barrelValue).toBeGreaterThan(0);
    expect(call.note).toMatch(/keeps in the hands a raise would fold/);
    expect(call.coaching!.headline).toMatch(/check-call|check-raised/i);
    // Never claims the check was right because of what happened afterwards.
    expect(check.coaching!.table).not.toMatch(/The trap worked/);
  });

  it("tells you to raise rather than call on a board full of draws", () => {
    const r = reviewHand(flop("Kd Kh", "Ks Qs Jd 6h 2c", K, B(30), C), "human");
    const call = r.decisions.at(-1)!;
    expect(call.plan).toBe("check-call");
    if (call.verdict !== "good" && call.verdict !== "close") {
      expect(call.coaching!.headline).toBe("You should have check-raised.");
      expect(call.coaching!.tip).toMatch(/draws/);
    }
  });
});

describe("board texture", () => {
  it("spots boards with lots of draws", () => {
    expect(drawHeavyBoard(["K♣", "8♦", "5♠"])).toBe(false);
    expect(drawHeavyBoard(["K♣", "8♦", "5♠", "7♥"])).toBe(true); // 8-7-5: straights
    expect(drawHeavyBoard(["K♣", "8♣", "2♠"])).toBe(true); // flush draw
    expect(drawHeavyBoard(["A♣", "3♦", "4♠"])).toBe(true); // wheel draws
    expect(drawHeavyBoard(["K♣", "8♦", "5♠", "7♥", "Q♥"])).toBe(false); // river: nothing left to draw
  });
});
