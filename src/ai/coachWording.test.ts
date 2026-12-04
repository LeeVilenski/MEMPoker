import { describe, expect, it } from "vitest";
import { applyAction, startHand } from "@/engine/game";
import type { HandState, PlayerAction } from "@/engine/types";
import { riggedDeck } from "@/test/rig";
import { reviewHand } from "./coach";

const play = (s: HandState, ...a: PlayerAction[]) => a.reduce((x, y) => applyAction(x, y), s);
const F: PlayerAction = { type: "fold" };
const C: PlayerAction = { type: "call" };
const B = (to: number): PlayerAction => ({ type: "bet", to });
const R = (to: number): PlayerAction => ({ type: "raise", to });

/**
 * You flop two pair (J♥7♥ on J-7-K) against an early raiser who overbets
 * every street; an ace comes on the turn and you raise all-in on the river
 * into aces.
 */
function twoPairIntoAces(): HandState {
  const P = (id: string, name: string) => ({ id, name, stack: 30000, isHuman: id === "me" });
  const players = [P("ivy", "Ivy Hale"), P("grace", "Grace Kim"), P("zara", "Zara Ueda"), P("bea", "Bea Price"), P("bent", "Ben Tan"), P("yusuf", "Yusuf Doyle"), P("benv", "Ben Vega"), P("me", "You")];
  let s = startHand(
    { matchSeed: "h1", handNumber: 1, smallBlind: 100, bigBlind: 200, ante: 200, buttonIndex: 0, players },
    { deck: riggedDeck(["9c 2d", "Qc 8d", "7d 2h", "Ah As", "6c 2s", "8c 3c", "Jh 7h", "Td 4h"], "Jd 7c Kc Ad 2d") },
  );
  s = play(s, F, R(500), F, F, C, F, F, F);
  s = play(s, B(2300), C);
  s = play(s, B(9200), C);
  return play(s, B(12300), R(18000), C);
}

describe("coach wording with a strong but beaten hand", () => {
  const r = reviewHand(twoPairIntoAces(), "me");
  const [pre, , turn, river] = r.decisions;

  it("talks about the raiser, not players still to act", () => {
    expect(pre.coaching!.maths).toMatch(/Ben Tan is likely to have/);
    expect(pre.coaching!.table).toMatch(/3 players still to act after you/);
    expect(pre.note).toMatch(/Still to act: Ivy Hale, Grace Kim, Zara Ueda/);
    // The card agrees with its verdict.
    if (pre.verdict === "good") expect(pre.coaching!.tip).not.toMatch(/Fold and wait/);
  });

  it("never calls two pair 'little', and says what changed since the flop", () => {
    expect(turn.best).toBe("Fold");
    expect(turn.coaching!.tip).not.toMatch(/you have little/);
    expect(turn.coaching!.tip).toMatch(/Two pair is a strong hand, but strong isn't the same as best/);
    expect(turn.coaching!.you).toMatch(/On the flop you'd have won .* The A♦ and another big bet change that/);
  });

  it("treats a river raise with two pair as a value raise, not a bluff", () => {
    expect(river.best).toBe("Fold");
    expect(river.coaching!.tip).not.toMatch(/semi-bluff/);
    expect(river.coaching!.maths).not.toMatch(/needs them to fold/);
    expect(river.coaching!.maths).toMatch(/hands that call a raise here mostly beat two pair/);
    expect(river.coaching!.table).not.toMatch(/Small bets/);
  });

  it("points the summary back to where the hand went wrong", () => {
    expect(r.plainSummary).toMatch(/It started on the turn/);
  });
});

describe("top two pair on a paired board, multiway and short-stacked", () => {
  // Hand 17: A♦K♠ on Q♣Q♠K♥, four-way, about 4,100 behind with 3,000 in the pot.
  it("wants a bet (all-in at this stack) rather than a check, and says why", () => {
    const P = (id: string, stack: number) => ({ id, name: id === "me" ? "You" : id, stack, isHuman: id === "me" });
    const players = [P("Joy", 39200), P("Chloe", 35750), P("Wren", 14700), P("Ned", 19700), P("me", 4700), P("Rae", 31750), P("Olu", 61400), P("Grace", 32800)];
    let s: HandState = startHand(
      { matchSeed: "h17", handNumber: 17, smallBlind: 150, bigBlind: 300, ante: 300, buttonIndex: 0, players },
      { deck: riggedDeck(["9h 8c", "7c 2h", "6c 2c", "Ad Ks", "8d 3c", "9c 4h", "5d 4d", "3d 3h"], "Qc Qs Kh 2d 7s") },
    );
    s = play(s, F, R(600), C, F, C, F, C, F);
    s = play(s, { type: "check" }, B(1500), F, F, F);
    const d = reviewHand(s, "me").decisions.at(-1)!;
    expect(d.thought.options.find((o) => o.label === "Check")!.ev).toBeLessThan(d.thought.options.find((o) => o.label === "Bet 1500")!.ev);
    expect(d.best).toMatch(/^Bet/);
    expect(d.coaching!.maths).not.toMatch(/turns it into a bluff/);
    expect(d.coaching!.maths).toMatch(/commits you anyway/);
  });
});

describe("an all-in river bluff into two players who checked", () => {
  // Hand 27: A♠3♠ in the small blind; checked to the river on 7-J-T-K-T, then all-in.
  it("explains why their checks weren't enough, with each player's folds", () => {
    const P = (id: string, stack: number) => ({ id, name: id === "me" ? "You" : id, stack, isHuman: id === "me" });
    const players = [P("Joy", 41750), P("Chloe", 39150), P("Ned", 15300), P("me", 5550), P("Rae", 51550), P("Olu", 62900), P("Grace", 23800)];
    let s: HandState = startHand(
      { matchSeed: "h27", handNumber: 27, smallBlind: 200, bigBlind: 400, ante: 400, buttonIndex: 2, players },
      { deck: riggedDeck(["As 3s", "9h 4c", "8c 2d", "6d 2h", "5c 2c", "Qd 4d", "Qh 6h"], "7s Jh Td Ks Tc") },
    );
    const K: PlayerAction = { type: "check" };
    s = play(s, F, F, F, F, R(1000), C, C, K, K, K, K, K, K, B(4550), F, F);
    const d = reviewHand(s, "me").decisions.at(-1)!;
    expect(d.best).toBe("Check");
    expect(d.coaching!.you).toMatch(/ace high, with the board's tens/);
    expect(d.coaching!.maths).toMatch(/Ned would fold .* and Rae would fold .*, but both of them have to fold, and that happens only/);
    expect(d.coaching!.tip).toMatch(/no big hand, not no hand/);
    expect(d.coaching!.tip).toMatch(/both of them to fold/);
    expect(d.coaching!.tip).toMatch(/whole stack/);
  });
});
