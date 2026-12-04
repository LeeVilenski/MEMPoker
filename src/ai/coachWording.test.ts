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
