import { describe, expect, it } from "vitest";
import { applyAction, startHand } from "@/engine/game";
import type { HandState, PlayerAction } from "@/engine/types";
import { riggedDeck } from "@/test/rig";
import { reviewHand, type HandReview } from "./coach";
import { GLOSSARY, GLOSSARY_PATTERN, lookup } from "./glossary";
import { conceptOf, LESSONS, lessonOfHand, sessionLessons } from "./lessons";
import { buildQuiz } from "./quiz";

const play = (s: HandState, ...a: PlayerAction[]) => a.reduce((x, y) => applyAction(x, y), s);
const F: PlayerAction = { type: "fold" };
const C: PlayerAction = { type: "call" };
const K: PlayerAction = { type: "check" };
const B = (to: number): PlayerAction => ({ type: "bet", to });
const R = (to: number): PlayerAction => ({ type: "raise", to });
const P = (id: string, name: string) => ({ id, name, stack: 10000, isHuman: id === "me" });

/** You raise A♠J♦, Bob calls; you bet small on J♥8♥3♣, call his turn bet, and bet small on the river. */
function hand(n = 1): HandState {
  let s = startHand(
    { matchSeed: "x", handNumber: n, smallBlind: 50, bigBlind: 100, ante: 0, buttonIndex: 3, players: [P("a", "Ann"), P("b", "Bob"), P("me", "You"), P("c", "Cat")] },
    { deck: riggedDeck(["7c 2d", "Kh Qh", "As Jd", "9s 9c"], "Jh 8h 3c 2s 5d") },
  );
  return play(s, R(300), F, F, C, K, B(250), C, B(600), C, K, B(1000), F);
}

describe("lessons", () => {
  const r = reviewHand(hand(), "me");

  it("tags every decision with the idea it was about", () => {
    expect(r.decisions.map((d) => d.concept)).toEqual(["starting-hands", "bet-size", "value-bet", "bet-size"]);
  });

  it("works for reviews saved before concepts existed", () => {
    for (const d of r.decisions) expect(conceptOf({ ...d, concept: undefined } as never)).toBe(d.concept);
  });

  it("picks the lesson of the hand from its key decision", () => {
    const l = lessonOfHand(r)!;
    expect(l.lesson).toBe(LESSONS[l.concept]);
    expect(l.got).toBe(false);
  });

  it("tallies the session by idea, most missed first", () => {
    const reviews: Record<number, HandReview> = { 1: r, 2: reviewHand(hand(2), "me") };
    const t = sessionLessons(reviews);
    expect(t[0]).toMatchObject({ concept: "bet-size", missed: 4, good: 0 });
    expect(t.find((x) => x.concept === "starting-hands")).toMatchObject({ good: 2, missed: 0 });
  });

  it("every lesson is complete and plain", () => {
    for (const l of Object.values(LESSONS)) {
      expect(l.title.length).toBeGreaterThan(4);
      for (const part of [l.title, l.idea, l.example, l.rule]) {
        if (part !== l.title) expect(part.length).toBeGreaterThan(20);
        expect(part).not.toMatch(/%|\bEV\b|equity/);
      }
    }
  });
});

describe("glossary", () => {
  const find = (text: string) => [...text.matchAll(new RegExp(GLOSSARY_PATTERN.source, "gi"))].map((m) => m[1].toLowerCase());
  it("finds terms, longest first, with plurals", () => {
    expect(find("A semi-bluff is not a bluff.")).toEqual(["semi-bluff", "bluff"]);
    expect(find("You missed 3 value bets and counted your outs.")).toEqual(["value bet", "outs"]);
    expect(find("Top pair with a weak kicker")).toEqual(["top pair", "kicker"]);
  });
  it("every term can be looked up", () => {
    for (const g of GLOSSARY) expect(lookup(g.term)).toBe(g);
  });
});

describe("quiz", () => {
  it("turns past decisions after the flop into questions", () => {
    const reviews = { 1: reviewHand(hand(), "me") };
    const q = buildQuiz(reviews, 100);
    expect(q.length).toBeGreaterThan(0);
    for (const item of q) {
      expect(["flop", "turn", "river"]).toContain(item.street);
      expect(item.yourCards).toMatch(/A♠ J♦/);
      // The question never gives the answer away.
      expect(item.story).not.toMatch(/Hands that play like this/);
      expect(item.rightPlays.length).toBeGreaterThan(0);
      expect(item.rightPlays.length).toBeLessThan(item.plays.length);
      expect(item.strengthAnswer).toBe(item.beatShare > 0.65 ? "most" : item.beatShare < 0.35 ? "few" : "half");
    }
  });
  it("is empty with nothing to practise", () => {
    expect(buildQuiz({}, 100)).toEqual([]);
  });
});
