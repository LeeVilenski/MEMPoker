import { describe, expect, it } from "vitest";
import { applyAction, publicView, startHand } from "@/engine/game";
import type { HandState, PlayerAction } from "@/engine/types";
import { riggedDeck } from "@/test/rig";
import { exportHandText } from "@/lib/export";
import { reviewHand } from "./coach";
import { plainCoaching } from "./plainCoach";
import { PROFILES, type ProfileKey } from "./profiles";
import { createRangeBot } from "./rangeBot";

const play = (s: HandState, ...a: PlayerAction[]) => a.reduce((x, y) => applyAction(x, y), s);

describe("coach cards never contradict themselves", () => {
  it("tips agree with what the table line said, across many simulated hands", () => {
    const keys = Object.keys(PROFILES) as ProfileKey[];
    const strongTable = /think they're ahead|feel really strong|feel good about|People don't do that unless/;
    const problems: string[] = [];
    let postflop = 0;
    for (let hn = 1; hn <= 150; hn++) {
      const players = Array.from({ length: 6 }, (_, i) => ({ id: i === 0 ? "human" : `p${i}`, name: i === 0 ? "You" : `P${i}`, stack: 4000, isHuman: i === 0 }));
      let s = startHand({ matchSeed: "consistency", handNumber: hn, smallBlind: 10, bigBlind: 20, buttonIndex: hn % 6, players });
      // A loose "you" so plenty of decisions happen after the flop.
      const bots = players.map((_, i) => createRangeBot(PROFILES[i === 0 ? (hn % 2 ? "maniac" : "station") : keys[(i + hn) % keys.length]].profile, `b${i}`));
      for (let guard = 0; !s.isComplete && guard < 200; guard++) {
        const id = s.players[s.toAct!].id;
        s = applyAction(s, bots[players.findIndex((p) => p.id === id)].decide(publicView(s, id)).action);
      }
      for (const d of reviewHand(s, "human").decisions) {
        const c = d.coaching!;
        if (d.street !== "preflop") postflop++;
        const where = `#${hn} ${d.street} ${d.took}: ${c.headline} | ${c.table} | ${c.tip}`;
        if (strongTable.test(c.table) && /look(ed)? (weak|unsure)/.test(c.tip)) problems.push(where);
        if (/could have (bet|raised)/.test(c.headline) && /^(Bet|Raise)/.test(d.took)) problems.push(where);
        if (/^Good /.test(c.headline) && d.verdict !== "good") problems.push(where);
        if (/You should have/.test(c.headline) && d.verdict === "good") problems.push(where);
        const foldRight = d.best === "Fold" || (d.took === "Fold" && d.verdict === "good");
        if (foldRight && /enough to keep going|good enough to call/.test(c.you)) problems.push(`${where} | ${c.you}`);
      }
    }
    expect(postflop).toBeGreaterThan(50);
    expect(problems).toEqual([]);
  }, 60_000);
});

describe("the maths line", () => {
  // Three-way pot: Kate (button) opens, Holly (small blind) and you (big blind) call.
  function multiwayRiver(...river: PlayerAction[]): HandState {
    return multiwayRiverWith("Qh 8d", ...river);
  }
  function multiwayRiverWith(hero: string, ...river: PlayerAction[]): HandState {
    let s = startHand(
      {
        matchSeed: "m", handNumber: 3, smallBlind: 100, bigBlind: 200, buttonIndex: 0,
        players: [
          { id: "kate", name: "Kate S.", stack: 20000 },
          { id: "holly", name: "Holly D.", stack: 20000 },
          { id: "human", name: "You", stack: 20000, isHuman: true },
        ],
      },
      { deck: riggedDeck(["6h 5c", hero, "Ac 3d"], "Jd 8s 4h Th 2c") },
    );
    s = play(s, { type: "raise", to: 600 }, { type: "call" }, { type: "call" });
    s = play(s, { type: "check" }, { type: "check" }, { type: "bet", to: 600 }, { type: "call" }, { type: "call" });
    s = play(s, { type: "check" }, { type: "check" }, { type: "check" });
    return play(s, ...river);
  }

  it("explains why betting a showdown hand into two players is worse than checking", () => {
    const h = multiwayRiver({ type: "check" }, { type: "bet", to: 2700 }, { type: "fold" }, { type: "fold" });
    const bet = reviewHand(h, "human").decisions.at(-1)!;
    expect(bet.best).toBe("Check");
    const c = bet.coaching!;
    expect(c.maths).toMatch(/mostly beat a pair of eights/);
    expect(c.tip).toMatch(/most of the hands that call beat you/);
    // They both folded: the card says so, and why it's still a mistake over time.
    expect(bet.followUp).toBe("they-folded");
    expect(c.maths).toMatch(/It worked this time/);
    // Both opponents are described, not just one.
    expect(c.table).toMatch(/Kate S\./);
    expect(c.table).toMatch(/Holly D\./);
  });

  it("values a multiway river bet per caller: a pair of tens is a thin value bet when they've both checked", () => {
    const h = multiwayRiverWith("Qs Td", { type: "check" }, { type: "bet", to: 2700 }, { type: "fold" }, { type: "fold" });
    const bet = reviewHand(h, "human").decisions.at(-1)!;
    expect(bet.best).toMatch(/^Bet/);
    expect(bet.coaching!.maths).not.toMatch(/turns it into a bluff/);
  });

  it("shows the price of a call", () => {
    const r = reviewHand(multiwayRiver(), "human");
    const preflopCall = r.decisions[0];
    expect(preflopCall.coaching!.maths).toMatch(/Calling 400 to win 1,400 needs you to win about 1 time in 5/);
  });

  it("exports one hand with its coaching as text", () => {
    const h = multiwayRiver({ type: "check" }, { type: "bet", to: 2700 }, { type: "fold" }, { type: "fold" });
    const text = exportHandText(h, "human", reviewHand(h, "human"), "WSOP Main Event");
    expect(text).toMatch(/^MEMPoker · WSOP Main Event · Hand #3/);
    expect(text).toMatch(/My cards: Q♥ 8♦/);
    expect(text).toMatch(/COACH: (Small mistake|Mistake) \(better: Check\)/);
    expect(text).toMatch(/The maths: /);
    expect(text).toMatch(/Coach's detailed working: /);
  });
});

describe("semi-bluffs", () => {
  it("explains a raise with a draw as winning two ways, not as the bettor looking weak", () => {
    // Hero in the big blind with an open-ended straight draw facing a big flop bet.
    let s = startHand(
      {
        matchSeed: "d", handNumber: 1, smallBlind: 10, bigBlind: 20, buttonIndex: 0,
        players: [{ id: "bot", name: "Dave", stack: 4000 }, { id: "human", name: "You", stack: 4000, isHuman: true }],
      },
      { deck: riggedDeck(["3h 6h", "Jh Jd"], "5d 4h Jc 9s 2c") },
    );
    s = play(s, { type: "raise", to: 60 }, { type: "call" }, { type: "check" }, { type: "bet", to: 120 }, { type: "fold" });
    const fold = reviewHand(s, "human").decisions.at(-1)!;
    expect(fold.verdict).not.toBe("good");
    expect(fold.best).toMatch(/^Raise/);
    expect(fold.coaching!.tip).toMatch(/draw/);
    expect(fold.coaching!.tip).not.toMatch(/looked (weak|unsure)/);
  });
});

describe("folds before the flop", () => {
  // 6 players, button seat 0. Deal order: SB(1) BB(2) UTG(3) HJ(4) CO(5) BTN(0).
  function facingEarlyRaise(heroSeat: number, heroCards: string): HandState {
    const players = Array.from({ length: 6 }, (_, i) => ({ id: i === heroSeat ? "human" : `p${i}`, name: i === heroSeat ? "You" : `P${i}`, stack: 6000, isHuman: i === heroSeat }));
    const hands = Array.from({ length: 6 }, (_, k) => {
      const seat = (k + 1) % 6;
      return seat === heroSeat ? heroCards : ["2c 3d", "4c 5d", "Ah Ad", "6c 8d", "9c Jd", "Qc 2h"][k];
    });
    let s = startHand({ matchSeed: "f", handNumber: 1, smallBlind: 100, bigBlind: 200, buttonIndex: 0, players }, { deck: riggedDeck(hands, "Ks 9d 4c 6h 2s") });
    s = play(s, { type: "raise", to: 600 }); // UTG opens
    while (!s.isComplete) s = play(s, { type: "fold" });
    return s;
  }

  it("explains a junk fold by the cards, not by the raiser", () => {
    const fold = reviewHand(facingEarlyRaise(5, "Td 7s"), "human").decisions[0];
    expect(fold.verdict).toBe("good");
    const c = fold.coaching!;
    expect(c.focus).toBe("hand");
    // Not a hand you'd play from a late seat anyway, raise or no raise.
    expect(c.you).toBe("You wouldn't play Ten-Seven offsuit from a late seat even if nobody had raised. The raise just makes it an easier fold.");
    expect(c.you).not.toMatch(/out of position/); // a late seat plays after the early raiser
    expect(c.tip).toMatch(/Calling a raise needs a real hand/);
  });

  it("separates hands you could open from hands good enough to call a raise", () => {
    const d = reviewHand(facingEarlyRaise(5, "Ad 9s"), "human").decisions[0];
    expect(d.verdict).toBe("good");
    expect(d.coaching!.you).toMatch(/^You could raise Ace-Nine offsuit first from a late seat, but it isn't strong enough to call someone who's already raised/);
  });

  it("mentions playing out of position only from the blinds", () => {
    const fold = reviewHand(facingEarlyRaise(1, "7d 2s"), "human").decisions[0];
    expect(fold.verdict).toBe("good");
    expect(fold.coaching!.you).toMatch(/out of position/);
    expect(fold.coaching!.tip).toMatch(/blinds/);
  });
});

describe("bet sizing", () => {
  // Hand #6 of a high roller: AK in the small blind 3-bets, Ned calls, flop A♠ 8♦ J♥.
  function flopThought() {
    const names = ["Mo", "Uma", "Vik", "Ned", "Carlos", "Arjun", "You", "Ziggy"];
    const players = names.map((n) => ({ id: n === "You" ? "human" : n, name: n, stack: 40000, isHuman: n === "You" }));
    let s = startHand(
      { matchSeed: "size", handNumber: 6, smallBlind: 100, bigBlind: 200, ante: 200, buttonIndex: 5, players },
      { deck: riggedDeck(["Ad Kc", "2c 3d", "4h 5s", "6c 7d", "9c 2d", "Qs Td", "3c 4d", "5c 6d"], "As 8d Jh 2h 3h") },
    );
    s = play(s, { type: "fold" }, { type: "fold" }, { type: "fold" }, { type: "raise", to: 500 }, { type: "fold" }, { type: "fold" });
    s = play(s, { type: "raise", to: 800 }, { type: "fold" }, { type: "call" }, { type: "bet", to: 1000 }, { type: "fold" });
    return reviewHand(s, "human").decisions[1].thought;
  }

  it("says which way to size and why, with both sizes' numbers", () => {
    const t = flopThought();
    const small = t.options.find((o) => o.label === "Bet 1000")!;
    const big = t.options.find((o) => o.label === "Bet 3000")!;
    big.ev = small.ev + 220;
    const c = plainCoaching(t, small.action, small.label, big.label, "small-mistake", false);
    expect(c.headline).toBe("Right idea, but bet bigger: betting 1½ times the pot (3,000) was better than half the pot (1,000).");
    expect(c.maths).toMatch(/Betting 1,000 \(half the pot\): they'd fold .*Betting 3,000 \(1½ times the pot\)/);
    expect(c.maths).toMatch(/Why bigger: you're ahead/);
    expect(c.maths).toMatch(/about 220 chips more/);
    expect(c.tip).toMatch(/bet as much as the hands you beat will still call/);

    const back = plainCoaching(t, big.action, big.label, small.label, "small-mistake", false);
    expect(back.headline).toMatch(/bet smaller/);
    expect(back.maths).toMatch(/Why smaller/);
  });
});
