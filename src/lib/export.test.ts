import { describe, expect, it } from "vitest";
import { reviewHand } from "@/ai/coach";
import { createRangeBot } from "@/ai/rangeBot";
import { applyAction, publicView } from "@/engine/game";
import { createMatch, dealNextHand, recordHand } from "@/engine/match";
import { exportJson, exportText } from "./export";

function session(hands: number) {
  const bot = createRangeBot(undefined, "b");
  const hero = createRangeBot(undefined, "h");
  let m = createMatch({
    players: [
      { id: "you", name: "You", stack: 5000000, isHuman: true },
      { id: "bot", name: "Bot", stack: 5000000 },
    ],
    smallBlind: 5,
    bigBlind: 10,
    seed: "export-seed-123",
  });
  const reasons: Record<number, Record<number, string>> = {};
  const reviews: Record<number, ReturnType<typeof reviewHand>> = {};
  while (!m.isOver && m.handNumber < hands) {
    const d = dealNextHand(m);
    m = d.match;
    let h = d.hand;
    while (!h.isComplete) {
      const id = h.players[h.toAct!].id;
      const dec = (id === "bot" ? bot : hero).decide(publicView(h, id));
      if (id === "bot") (reasons[h.config.handNumber] ??= {})[h.log.length] = dec.reasoning;
      h = applyAction(h, dec.action);
    }
    reviews[h.config.handNumber] = reviewHand(h, "you");
    m = recordHand(m, h);
  }
  return { match: m, heroId: "you", botReasons: reasons, reviews };
}

describe("export", () => {
  it("text export covers every hand with coach notes, and hides the seed mid-match", () => {
    const s = session(5);
    expect(s.match.isOver).toBe(false);
    const text = exportText({ ...s, seedRevealed: false });
    expect(text.match(/=== Hand #/g)?.length).toBe(s.match.hands.length);
    expect(text).toContain("Coach [");
    expect(text).toContain("Coach summary:");
    expect(text).not.toContain("export-seed-123");
    expect(exportText({ ...s, seedRevealed: true })).toContain("export-seed-123");
  });

  it("json export parses and strips decks and seed", () => {
    const s = session(3);
    const json = exportJson({ ...s, seedRevealed: false });
    expect(s.match.isOver).toBe(false);
    const data = JSON.parse(json);
    expect(data.hands.length).toBe(s.match.hands.length);
    expect(json).not.toContain("initialDeck");
    expect(json).not.toContain('"deck"');
    expect(json).not.toContain("export-seed-123");
    expect(data.hands[0].coach.decisions.length).toBeGreaterThan(0);
    for (const hand of data.hands) {
      const shown = new Set(
        hand.log.filter((entry: { kind: string }) => entry.kind === "showdown")
          .map((entry: { playerId: string }) => entry.playerId),
      );
      for (const player of hand.players) {
        if (player.id !== "you" && !shown.has(player.id)) {
          expect(player.holeCards).toEqual([]);
        }
      }
    }
  });
});
