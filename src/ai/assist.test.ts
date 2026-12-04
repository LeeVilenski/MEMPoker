import { describe, expect, it } from "vitest";
import { applyAction, publicView, startHand } from "@/engine/game";
import type { HandState, PlayerAction } from "@/engine/types";
import { riggedDeck } from "@/test/rig";
import { helpSplit } from "@/game/session";
import { assistHand, sizingSentence } from "./assist";
import { handleRequest } from "./service";
import type { HandReview } from "./coach";

const play = (s: HandState, ...a: PlayerAction[]) => a.reduce((x, y) => applyAction(x, y), s);
const F: PlayerAction = { type: "fold" };
const C: PlayerAction = { type: "call" };
const K: PlayerAction = { type: "check" };
const B = (to: number): PlayerAction => ({ type: "bet", to });
const R = (to: number): PlayerAction => ({ type: "raise", to });
const P = (id: string, name: string) => ({ id, name, stack: 10000, isHuman: id === "me" });
const config = { matchSeed: "x", handNumber: 1, smallBlind: 50, bigBlind: 100, ante: 0, buttonIndex: 3, players: [P("a", "Ann"), P("b", "Bob"), P("me", "You"), P("c", "Cat")] };

/** You raise A♠J♦, Bob calls; on J♥8♥3♣ Bob checks, you bet, he calls; on the 2♠ he bets half the pot. Your turn. */
function facingTurnBet(bobCards = "Kh Qh"): HandState {
  let s = startHand(config, { deck: riggedDeck(["7c 2d", bobCards, "As Jd", "9s 9c"], "Jh 8h 3c 2s 5d") });
  s = play(s, R(300), F, F, C, K, B(250), C);
  return play(s, B(600));
}

describe("live hand helper", () => {
  it("never depends on anyone else's hidden cards", () => {
    const a = assistHand(publicView(facingTurnBet("Kh Qh"), "me"), {}, "suggest");
    const b = assistHand(publicView(facingTurnBet("8d 8s"), "me"), {}, "suggest");
    expect(b).toEqual(a);
  });

  it("strength mode: how your hand stacks up and the price, but no suggestion", () => {
    const a = assistHand(publicView(facingTurnBet(), "me"), {}, "strength");
    expect(a.you).toMatch(/^If the hand plays out to the end, you'd win/);
    expect(a.strength).toMatch(/^You're .*You have a pair of Jacks/);
    expect(a.price).toBe("They bet half the pot. You call 600 to win 1,750, so you need to win 1 time in 4.");
    expect(a.table).toMatch(/^Bob bet half the pot/);
    expect(a.suggestion).toBeUndefined();
    expect(a.mode).toBe("strength");
  });

  it("suggestion mode: the play, its purpose and why", () => {
    const a = assistHand(publicView(facingTurnBet(), "me"), {}, "suggest");
    expect(a.suggestion).toBeDefined();
    expect(a.suggestion!.label).toMatch(/^(Call|Raise)/);
    expect(a.suggestion!.purpose).toBeDefined();
    expect(a.suggestion!.why!.length).toBeGreaterThan(20);
    if (a.suggestion!.action.type === "raise") expect(a.suggestion!.label).toMatch(/pot\)$/);
  });

  it("before anyone raises: where your two cards rank for your seat", () => {
    const s = startHand(config, { deck: riggedDeck(["7c 2d", "Kh Qh", "As Ad", "9s 9c"], "Jh 8h 3c 2s 5d") });
    const a = assistHand(publicView(s, "me"), {}, "suggest");
    expect(a.you).toMatch(/a pair of Aces: the best of the 169 starting hands\. From your seat.*Yours is one of them/);
    expect(a.suggestion!.action.type).toBe("raise");
    expect(a.strength).toBeUndefined();
  });

  it("before the flop the suggestion always agrees with the range line", () => {
    // Hands near the edge: the bots mix raise/fold there, the coach mustn't.
    for (const cards of ["Ah 9c", "Kd 9c", "Qh Tc", "As 5d", "7h 7d", "Jc Tc", "Ks Jd", "9h 8h"])
      for (let n = 1; n <= 6; n++) {
        const s = startHand({ ...config, handNumber: n }, { deck: riggedDeck(["7c 2d", "Kh Qh", cards, "9s 9c"], "Jh 8h 3c 2s 5d") });
        const a = assistHand(publicView(s, "me"), {}, "suggest");
        const inRange = /Yours is one of them/.test(a.you);
        expect(a.suggestion!.action.type, `${cards} #${n}: ${a.you}`).toBe(inRange ? "raise" : "fold");
      }
  });

  it("is routed through the AI service", () => {
    const view = publicView(facingTurnBet(), "me");
    const r = handleRequest({ type: "assist", view, models: {}, mode: "strength" });
    expect((r as { price?: string }).price).toMatch(/^They bet half the pot/);
  });
});

describe("helpSplit", () => {
  it("counts coached decisions by how much help you had", () => {
    const d = (verdict: string) => ({ verdict }) as never;
    const reviews = {
      1: { decisions: [d("good"), d("mistake")] },
      2: { decisions: [d("small-mistake")] },
      3: { decisions: [d("good")] },
      4: { decisions: [] },
    } as unknown as Record<number, HandReview>;
    const split = helpSplit({ reviews, helped: { 2: "strength", 3: "suggest" } });
    expect(split.off).toEqual({ hands: 1, decisions: 2, mistakes: 1 });
    expect(split.strength).toEqual({ hands: 1, decisions: 1, mistakes: 1 });
    expect(split.suggest).toEqual({ hands: 1, decisions: 1, mistakes: 0 });
  });
});

describe("bet sizes next to the pot", () => {
  it("before the flop: big blinds and the pot (your screenshot: 100/200 with a 200 ante)", () => {
    const players = ["a", "b", "c", "d", "me", "f"].map((id) => ({ id, name: id, stack: 60000, isHuman: id === "me" }));
    let s = startHand({ matchSeed: "t", handNumber: 1, smallBlind: 100, bigBlind: 200, ante: 200, buttonIndex: 0, players }, {
      deck: riggedDeck(["7c 2d", "8c 3d", "9c 4d", "Tc 5d", "Kh Ah", "Jc 6d"], "2h 3h 4s 5s 6s"),
    });
    while (s.players[s.toAct!].id !== "me") s = applyAction(s, F);
    const view = publicView(s, "me");
    expect(view.pot).toBe(500);
    expect(sizingSentence({ type: "raise", to: 500 }, view)).toBe(
      "That's 2.5 big blinds. There's 500 in the pot and 200 to call. Raising to 500 means calling 200, then adding 300 more: a bit less than half the pot once you've called (700).",
    );
    const a = assistHand(view, {}, "suggest");
    if (a.suggestion?.action.type === "raise") expect(a.suggestion.sizing).toMatch(/big blinds\. There's 500 in the pot/);
  });

  it("after the flop: the pot and the share", () => {
    const view = publicView(facingTurnBet(), "me");
    expect(sizingSentence({ type: "raise", to: 2400 }, view)).toBe("There's 1,750 in the pot and 600 to call. Raising to 2,400 means calling 600, then adding 1,800 more: three-quarters of the pot once you've called (2,350).");
    expect(sizingSentence({ type: "call" }, view)).toBeUndefined();
  });
});
