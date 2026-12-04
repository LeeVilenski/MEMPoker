import { describe, expect, it } from "vitest";
import { applyAction, startHand } from "@/engine/game";
import type { HandState, PlayerAction } from "@/engine/types";
import { riggedDeck } from "@/test/rig";
import { exportHandText } from "@/lib/export";
import { reviewHand } from "./coach";

const play = (s: HandState, ...a: PlayerAction[]) => a.reduce((x, y) => applyAction(x, y), s);
const F: PlayerAction = { type: "fold" };
const C: PlayerAction = { type: "call" };
const K: PlayerAction = { type: "check" };
const B = (to: number): PlayerAction => ({ type: "bet", to });
const R = (to: number): PlayerAction => ({ type: "raise", to });
const P = (id: string, name: string) => ({ id, name, stack: 10000, isHuman: id === "me" });
const EXAMPLE = /\((?:10|[2-9AKQJ])-(?:10|[2-9AKQJ])[,)]/;
const JARGON = ["%", "equity", "range", "EV", "BB"];

/** Four-handed: you raise A♠J♦ under the gun, Bob calls from the big blind; J♥8♥3♣ 2♠ 5♦. */
function headsUpToRiver(): HandState {
  let s = startHand(
    { matchSeed: "x", handNumber: 1, smallBlind: 50, bigBlind: 100, ante: 0, buttonIndex: 3, players: [P("a", "Ann"), P("b", "Bob"), P("me", "You"), P("c", "Cat")] },
    { deck: riggedDeck(["7c 2d", "Kh Qh", "As Jd", "9s 9c"], "Jh 8h 3c 2s 5d") },
  );
  s = play(s, R(300), F, F, C);
  s = play(s, K, B(250), C); // flop: a continuation bet
  s = play(s, B(600), C); // turn: Bob bets half the pot
  return play(s, K, B(1000), F);
}

describe("coach card: how strong, the price, why", () => {
  const r = reviewHand(headsUpToRiver(), "me");
  const [, flop, turn, river] = r.decisions;

  it("says how your hand stacks up, with example hands", () => {
    for (const d of [flop, turn, river]) {
      const lines = d.coaching!.strength!.split("\n");
      expect(lines[0]).toMatch(/^You're (probably|well) ahead\. You have a pair of Jacks \(top pair\)/);
      expect(d.coaching!.strength).toMatch(/Bob /);
      if (!/well ahead/.test(lines[0])) expect(lines[1]).toMatch(/^What beats you: .*/), expect(lines[1]).toMatch(EXAMPLE);
    }
    // Flush and straight draws are still live on the flop.
    expect(flop.coaching!.strength).toMatch(/can catch up on the next card/);
    expect(river.coaching!.strength).not.toMatch(/catch up/);
  });

  it("names what the opponent did", () => {
    expect(turn.coaching!.table).toMatch(/^Bob bet half the pot on the turn/);
  });

  it("gives the price in terms of the pot", () => {
    expect(turn.coaching!.price).toBe("They bet half the pot. You call 600 to win 1,750, so you need to win 1 time in 4.");
    expect(flop.coaching!.price).toMatch(/is 1½ times the pot/);
  });

  it("explains the purpose: a value bet that's also a continuation bet", () => {
    expect(flop.purpose!.best.purpose).toBe("value");
    expect(flop.purpose!.best.isCbet).toBe(true);
    expect(flop.coaching!.why).toMatch(/value bet/);
    expect(flop.coaching!.why).toMatch(/continuation bet/);
    expect(flop.coaching!.why).toMatch(/Hands like .* can call, and you beat them/);
  });

  it("keeps the new rows free of jargon and percentages", () => {
    for (const d of r.decisions)
      for (const part of [d.coaching!.strength, d.coaching!.price, d.coaching!.why, d.coaching!.table])
        for (const word of JARGON) if (part) expect(part, part).not.toContain(word);
  });

  it("includes the new rows in the text export", () => {
    const text = exportHandText(headsUpToRiver(), "me", r);
    expect(text).toMatch(/How strong: You're/);
    expect(text).toMatch(/The price: They bet half the pot/);
    expect(text).toMatch(/Why: /);
  });
});

describe("several opponents", () => {
  it("says how likely it is that someone beats you", () => {
    let s = startHand(
      { matchSeed: "y", handNumber: 2, smallBlind: 50, bigBlind: 100, ante: 0, buttonIndex: 3, players: [P("a", "Ann"), P("b", "Bob"), P("me", "You"), P("c", "Cat")] },
      { deck: riggedDeck(["7c 7d", "Kh Qh", "As Jd", "9s 8s"], "Jh 6h 3c 2s 5d") },
    );
    s = play(s, R(300), C, C, C); // everyone calls your raise
    s = play(s, K, K, B(600), F, F, F);
    const flop = reviewHand(s, "me").decisions[1];
    expect(flop.strength!.opponents).toHaveLength(3);
    expect(flop.strength!.someoneBeatsYou).toBeGreaterThan(Math.max(...flop.strength!.opponents.map((o) => o.vs!.beatsYou.share)));
    const lines = flop.coaching!.strength!.split("\n");
    expect(lines[0]).toMatch(/one of the 3 players beats it right now about/);
    // A line for every player still in.
    for (const name of ["Ann", "Bob", "Cat"]) expect(lines.some((l) => l.startsWith(`${name} `))).toBe(true);
  });
});

describe("before the flop", () => {
  it("names the hands a raiser has", () => {
    let s = startHand(
      { matchSeed: "z", handNumber: 3, smallBlind: 50, bigBlind: 100, ante: 0, buttonIndex: 3, players: [P("a", "Ann"), P("b", "Bob"), P("c", "Cat"), P("me", "You")] },
      { deck: riggedDeck(["7c 2d", "8h 3h", "Qs Qc", "Kd Jd"], "Jh 6h 3c 2s 5d") },
    );
    s = play(s, R(300), F, F, F); // Cat raises under the gun, you fold K-J on the button
    const d = reviewHand(s, "me").decisions[0];
    expect(d.coaching!.table).toMatch(/Hands that play like this (go from|:)/);
    expect(d.coaching!.table).not.toMatch(/%/);
  });
});

describe("preflop price", () => {
  it("doesn't call a preflop raise a share of the pot", () => {
    let s = startHand(
      { matchSeed: "z", handNumber: 3, smallBlind: 50, bigBlind: 100, ante: 0, buttonIndex: 3, players: [P("a", "Ann"), P("b", "Bob"), P("c", "Cat"), P("me", "You")] },
      { deck: riggedDeck(["7c 2d", "8h 3h", "Qs Qc", "Kd Jd"], "Jh 6h 3c 2s 5d") },
    );
    s = play(s, R(300), F, F, F);
    expect(reviewHand(s, "me").decisions[0].coaching!.price).toBe("You call 300 to win 450, so you need to win 2 times in 5.");
  });
});
