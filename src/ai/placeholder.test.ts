import { describe, expect, it } from "vitest";
import { applyAction, publicView } from "@/engine/game";
import { createMatch, dealNextHand, recordHand } from "@/engine/match";
import { placeholderBot } from "./placeholder";

describe("placeholder bot", () => {
  it("only ever makes legal actions over a long self-play match", () => {
    for (const seed of ["a", "b", "c"]) {
      let m = createMatch({
        players: [
          { id: "x", name: "X", stack: 1000 },
          { id: "y", name: "Y", stack: 1000 },
        ],
        smallBlind: 5,
        bigBlind: 10,
        seed,
      });
      while (!m.isOver && m.handNumber < 300) {
        const dealt = dealNextHand(m);
        m = dealt.match;
        let h = dealt.hand;
        while (!h.isComplete) {
          const id = h.players[h.toAct!].id;
          h = applyAction(h, placeholderBot.decide(publicView(h, id)).action);
        }
        m = recordHand(m, h);
      }
      expect(m.seats.reduce((t, s) => t + s.stack, 0)).toBe(2000);
    }
  });
});
