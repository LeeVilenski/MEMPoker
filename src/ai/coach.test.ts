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

describe("coach reads big preflop shoves as strong", () => {
  it("reads a 100 BB four-bet shove as premium hands", () => {
    // 6 players, button seat 0. Deal order p1(SB=hero) p2(BB) p3 p4 p5 p0.
    let s = startHand(
      {
        matchSeed: "k", handNumber: 1, smallBlind: 150, bigBlind: 300, ante: 300, buttonIndex: 0,
        players: [
          { id: "p0", name: "Btn", stack: 22000 },
          { id: "human", name: "You", stack: 13250, isHuman: true },
          { id: "p2", name: "Big", stack: 31450 },
          { id: "p3", name: "U1", stack: 30000 },
          { id: "p4", name: "U2", stack: 30000 },
          { id: "p5", name: "U3", stack: 30000 },
        ],
      },
      { deck: riggedDeck(["Kc Qs", "As Ad", "7h 2s", "Qd Ac", "9s Ks", "4h 3c"], "Kh Tc 9d 9c 8h") },
    );
    s = play(s, { type: "fold" }, { type: "call" }, { type: "raise", to: 1050 }, { type: "fold" }); // p3 fold, p4 limp, p5 raise, p0 fold
    s = play(s, { type: "raise", to: 1800 }); // hero squeezes from SB
    s = play(s, { type: "raise", to: 31150 }); // BB shoves 100+ BB
    s = play(s, { type: "fold" }, { type: "fold" }, { type: "call" }); // others fold, hero calls
    const r = reviewHand(s, "human");
    const call = r.decisions.at(-1)!;
    // The shove is read as premium hands (QQ+/AK), so KQ is well behind…
    expect(call.thought.reads[0].width).toBeLessThan(0.05);
    expect(call.thought.equity!).toBeLessThan(0.4);
    // …and the squeeze that led to it is flagged.
    const squeeze = r.decisions.find((d) => d.took.startsWith("Raise"))!;
    expect(squeeze.verdict).not.toBe("good");
  });
});

describe("plain-English coaching", () => {
  it("explains a bad call in short, jargon-free parts", () => {
    const r = reviewHand(riverFacingBet("Jh Th", 200, { type: "call" }), "human");
    const river = r.decisions.at(-1)!;
    const c = river.coaching!;
    expect(c.headline).toBe("You should have folded.");
    // Talks about the opponent as a person, not about models.
    expect(c.table).toMatch(/^Bot /);
    expect(c.table).toMatch(/they/);
    expect(c.you).toMatch(/You had no pair/);
    expect(c.you).toMatch(/You'd win/);
    expect(c.tip.length).toBeGreaterThan(10);
    for (const part of [c.headline, c.table, c.you, c.tip]) {
      for (const word of ["equity", "EV", "range", "model", "pot odds", "%", "BB"]) expect(part).not.toContain(word);
      expect(part.split(/[.!?]\s/).length).toBeLessThanOrEqual(3);
    }
    expect(river.plain).toContain(c.headline);
    expect(r.plainSummary!).toMatch(/you called, but you should have folded/);
  });

  it("explains every decision, including preflop, in plain words", () => {
    const r = reviewHand(riverFacingBet("Qd 9c", 60, { type: "call" }), "human");
    for (const d of r.decisions) {
      expect(d.coaching).toBeTruthy();
      expect(d.coaching!.headline.length).toBeGreaterThan(4);
      expect(d.plain!).not.toMatch(/equity|range|EV\b/);
    }
  });

  it("praises a good fold", () => {
    const river = reviewHand(riverFacingBet("Jh Th", 200, { type: "fold" }), "human").decisions.at(-1)!;
    expect(river.coaching!.headline).toBe("Good fold.");
  });
});
