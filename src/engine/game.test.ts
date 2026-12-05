import { describe, expect, it } from "vitest";
import { fullDeck, parseCards, type Card } from "./cards";
import { applyAction, buildPots, IllegalActionError, legalActions, potSize, publicView, startHand } from "./game";
import { createMatch, dealNextHand, recordHand } from "./match";
import type { HandState, PlayerAction, SeatConfig } from "./types";

/**
 * Build a deck that deals `holes` (in deal order: left of button first) and then the board.
 * Hole cards are dealt one at a time in two rounds.
 */
function riggedDeck(holes: string[], board: string): Card[] {
  const hs = holes.map(parseCards);
  const b = parseCards(board);
  const order: Card[] = [];
  for (let r = 0; r < 2; r++) for (const h of hs) order.push(h[r]);
  const filler = (n: number) => {
    const used = new Set([...order, ...b]);
    return fullDeck().filter((c) => !used.has(c)).slice(0, n);
  };
  const burns = filler(3);
  order.push(burns[0], ...b.slice(0, 3), burns[1], b[3], burns[2], b[4]);
  const used = new Set(order);
  return [...order, ...fullDeck().filter((c) => !used.has(c))];
}

const seats = (...stacks: number[]): SeatConfig[] =>
  stacks.map((stack, i) => ({ id: `p${i}`, name: `P${i}`, stack }));

function hand(stacks: number[], button = 0, deck?: Card[]): HandState {
  return startHand(
    { matchSeed: "test", handNumber: 1, smallBlind: 5, bigBlind: 10, buttonIndex: button, players: seats(...stacks) },
    { deck },
  );
}

function play(s: HandState, ...actions: PlayerAction[]): HandState {
  for (const a of actions) s = applyAction(s, a);
  return s;
}

const totalChips = (s: HandState) => s.players.reduce((t, p) => t + p.stack + p.committedTotal * (s.isComplete ? 0 : 1), 0);

describe("heads-up order", () => {
  it("button posts SB and acts first preflop, last postflop", () => {
    let s = hand([1000, 1000]);
    expect(s.players[0].position).toBe("BTN");
    expect(s.players[1].position).toBe("BB");
    expect(s.players[0].committedStreet).toBe(5);
    expect(s.toAct).toBe(0);
    s = play(s, { type: "call" });
    expect(s.toAct).toBe(1); // BB option
    expect(legalActions(s)!.canCheck).toBe(true);
    s = play(s, { type: "check" });
    expect(s.street).toBe("flop");
    expect(s.board).toHaveLength(3);
    expect(s.toAct).toBe(1); // BB first postflop
  });

  it("fold preflop returns uncalled blind and awards pot", () => {
    let s = hand([1000, 1000]);
    s = play(s, { type: "fold" });
    expect(s.isComplete).toBe(true);
    expect(s.players[0].stack).toBe(995);
    expect(s.players[1].stack).toBe(1005);
    expect(s.log.some((e) => e.kind === "uncalled" && e.amount === 5)).toBe(true);
  });
});

describe("6-max positions and order", () => {
  it("labels seats and starts with UTG", () => {
    const s = hand([1000, 1000, 1000, 1000, 1000, 1000], 2);
    const byPos = Object.fromEntries(s.players.map((p) => [p.position, p.seatIndex]));
    expect(byPos).toEqual({ BTN: 2, SB: 3, BB: 4, UTG: 5, HJ: 0, CO: 1 });
    expect(s.toAct).toBe(5);
  });
});

describe("9-max positions and order", () => {
  it("labels all nine seats uniquely and starts action left of the big blind", () => {
    const state = hand(Array(9).fill(1000), 4);
    const positions = state.players.map((p) => p.position);
    expect(positions).toEqual(["UTG+2", "LJ", "HJ", "CO", "BTN", "SB", "BB", "UTG", "UTG+1"]);
    expect(new Set(positions).size).toBe(9);
    expect(state.toAct).toBe(7);
  });
});

describe("bet sizing rules", () => {
  it("min-raise is the size of the last raise", () => {
    let s = hand([1000, 1000, 1000]);
    // 3-handed: BTN acts first preflop
    expect(legalActions(s)!.minTo).toBe(20);
    s = play(s, { type: "raise", to: 30 }); // raise of 20
    expect(legalActions(s)!.minTo).toBe(50);
    expect(() => play(s, { type: "raise", to: 45 })).toThrow(IllegalActionError);
  });

  it("short all-in raise does not reopen action to the original raiser", () => {
    // p0 BTN 1000, p1 SB 1000, p2 BB 1000; then p1 will be short.
    let s = hand([1000, 65, 1000]);
    s = play(s, { type: "raise", to: 40 }); // BTN raises 30 more
    s = play(s, { type: "raise", to: 65 }); // SB all-in, only +25: incomplete
    expect(s.players[1].allIn).toBe(true);
    // BB has not acted since the full raise: may re-raise. Min = 65 + 30.
    expect(legalActions(s)!.canRaise).toBe(true);
    expect(legalActions(s)!.minTo).toBe(95);
    s = play(s, { type: "call" });
    // BTN faced only an incomplete raise: call or fold, no raise.
    const l = legalActions(s)!;
    expect(s.toAct).toBe(0);
    expect(l.canCall).toBe(true);
    expect(l.canRaise).toBe(false);
  });

  it("a full re-raise after a short all-in reopens action", () => {
    let s = hand([1000, 65, 1000]);
    s = play(s, { type: "raise", to: 40 }, { type: "raise", to: 65 }, { type: "raise", to: 200 });
    expect(legalActions(s)!.canRaise).toBe(true);
  });

  it("cannot check facing a bet or fold when free", () => {
    let s = hand([1000, 1000]);
    expect(() => play(s, { type: "check" })).toThrow(IllegalActionError);
    s = play(s, { type: "call" });
    expect(() => play(s, { type: "fold" })).toThrow(IllegalActionError);
  });

  it("logs pot odds and bet size as a fraction of the pot", () => {
    let s = hand([1000, 1000]);
    s = play(s, { type: "call" }, { type: "check" }); // pot 20, flop
    s = play(s, { type: "bet", to: 15 }); // 75% pot
    const bet = s.log.at(-1)!;
    expect(bet.kind === "action" && bet.potFraction).toBe(0.75);
    s = play(s, { type: "call" });
    const call = s.log.filter((e) => e.kind === "action").at(-1)!;
    expect(call.kind === "action" && call.potOdds).toBe(0.3); // 15 / (35 + 15)
  });
});

describe("side pots and showdown", () => {
  it("buildPots splits layers by contribution", () => {
    const pots = buildPots([
      { id: "a", committedTotal: 50, folded: false },
      { id: "b", committedTotal: 200, folded: false },
      { id: "c", committedTotal: 200, folded: false },
      { id: "d", committedTotal: 30, folded: true },
    ]);
    expect(pots.map((p) => [p.amount, p.eligible.sort()])).toEqual([
      [180, ["a", "b", "c"]],
      [300, ["b", "c"]],
    ]);
  });

  it("short stack wins main pot, bigger hand wins side pot", () => {
    // Deal order from left of BTN(p0): p1, p2, p0.
    const deck = riggedDeck(["Ah Ad", "Kh Kd", "Qh Qd"], "2c 7s 9d 3h 4c"); // p1 AA, p2 KK, p0 QQ
    let s = hand([1000, 100, 500], 0, deck);
    s = play(s, { type: "raise", to: 500 }); // p0 (BTN, 1000 deep) raises to 500
    s = play(s, { type: "call" }); // p1 (SB) calls all-in for 100
    s = play(s, { type: "call" }); // p2 calls 500 total → all-in
    expect(s.isComplete).toBe(true);
    expect(s.board).toHaveLength(5);
    const [main, side] = s.result!.pots;
    expect(main).toMatchObject({ amount: 300, winners: ["p1"] });
    expect(side).toMatchObject({ amount: 800, winners: ["p2"] });
    expect(s.players.map((p) => p.stack)).toEqual([500, 300, 800]);
    expect(s.result!.net).toEqual({ p0: -500, p1: 200, p2: 300 });
  });

  it("split pot gives odd chip to first winner left of the button", () => {
    const deck = riggedDeck(["2c 3d", "2d 3c", "4h 5h"], "As Ks Qs Js Ts"); // royal flush on board: everyone ties
    let s = startHand(
      { matchSeed: "t", handNumber: 1, smallBlind: 5, bigBlind: 10, buttonIndex: 0, players: seats(1000, 1000, 1000) },
      { deck },
    );
    // BTN raises to 25, SB folds (5 dead), BB calls → pot 55, split between BTN and BB.
    s = play(s, { type: "raise", to: 25 }, { type: "fold" }, { type: "call" });
    while (!s.isComplete) s = play(s, { type: "check" }, { type: "check" });
    const awards = s.log.filter((e) => e.kind === "award");
    // Pot 55 split between BB (p2) and BTN (p0): p2 is left of button first.
    expect(awards).toEqual([
      expect.objectContaining({ playerId: "p2", amount: 28 }),
      expect.objectContaining({ playerId: "p0", amount: 27 }),
    ]);
  });

  it("chips are conserved across random-ish play", () => {
    for (let h = 1; h <= 200; h++) {
      let s = startHand({
        matchSeed: "cons",
        handNumber: h,
        smallBlind: 5,
        bigBlind: 10,
        buttonIndex: h % 4,
        players: seats(300, 150, 1000, 40),
      });
      let i = 0;
      while (!s.isComplete) {
        const l = legalActions(s)!;
        const pick = (h * 7 + i++) % 4;
        if (pick === 0 && l.canRaise) s = applyAction(s, { type: "raise", to: l.maxTo });
        else if (pick === 1 && l.canBet) s = applyAction(s, { type: "bet", to: l.minTo });
        else if (pick === 2 && l.canFold) s = applyAction(s, { type: "fold" });
        else s = applyAction(s, l.canCall ? { type: "call" } : { type: "check" });
      }
      expect(s.players.reduce((t, p) => t + p.stack, 0)).toBe(1490);
    }
  });
});

describe("public view hides private information", () => {
  it("strips opponents' cards, the deck and the seed", () => {
    const s = hand([1000, 1000]);
    const v = publicView(s, "p1");
    expect(v.players[0].holeCards).toBeNull();
    expect(v.players[1].holeCards).toHaveLength(2);
    expect("deck" in v).toBe(false);
    expect("initialDeck" in v).toBe(false);
    expect(v.config.matchSeed).toBe("");
    const json = JSON.stringify(v);
    for (const c of s.players[0].holeCards) expect(json).not.toContain(`"${c}"`);
    expect(v.legal).toBeNull(); // not p1's turn
    expect(publicView(s, "p0").legal).not.toBeNull();
  });
});

describe("match", () => {
  it("rotates the button, carries stacks and ends when one player is left", () => {
    let m = createMatch({ players: seats(100, 100), smallBlind: 5, bigBlind: 10, seed: "m" });
    const buttons: number[] = [];
    while (!m.isOver && m.handNumber < 500) {
      const dealt = dealNextHand(m);
      m = dealt.match;
      let h = dealt.hand;
      buttons.push(h.config.buttonIndex);
      // First three hands: button folds. Then both players shove/call.
      while (!h.isComplete) {
        const l = legalActions(h)!;
        if (m.handNumber <= 3 && l.canFold) h = applyAction(h, { type: "fold" });
        else h = applyAction(h, l.canRaise ? { type: "raise", to: l.maxTo } : l.canCall ? { type: "call" } : { type: "check" });
      }
      m = recordHand(m, h);
    }
    expect(m.isOver).toBe(true);
    expect(m.seats.reduce((t, s) => t + s.stack, 0)).toBe(200);
    expect(buttons.slice(0, 3)).toEqual([0, 1, 0]);
    expect(m.hands.length).toBeGreaterThan(3);
  });

  it("pot size helper matches committed chips", () => {
    const s = hand([1000, 1000]);
    expect(potSize(s)).toBe(15);
    expect(totalChips(s)).toBe(2000);
  });
});

describe("big-blind ante", () => {
  const withAnte = (stacks: number[], deck?: Card[]) =>
    startHand(
      { matchSeed: "a", handNumber: 1, smallBlind: 5, bigBlind: 10, ante: 10, buttonIndex: 0, players: seats(...stacks) },
      { deck },
    );

  it("adds dead money to the pot and the winner takes it", () => {
    let s = withAnte([1000, 1000, 1000]);
    expect(potSize(s)).toBe(25);
    expect(s.players[2].stack).toBe(980);
    s = play(s, { type: "fold" }, { type: "fold" }); // BTN, SB fold
    expect(s.isComplete).toBe(true);
    expect(s.players[2].stack).toBe(1005); // gets back blind + ante + SB
    expect(s.players.reduce((t, p) => t + p.stack, 0)).toBe(3000);
  });

  it("goes in the main pot when there are side pots", () => {
    const deck = riggedDeck(["Ah Ad", "Kh Kd", "Qh Qd"], "2c 7s 9d 3h 4c"); // p1 AA, p2 KK, p0 QQ
    let s = withAnte([1000, 100, 500], deck);
    s = play(s, { type: "raise", to: 490 }, { type: "call" }, { type: "call" });
    const [main, side] = s.result!.pots;
    expect(main.amount).toBe(310); // 3×100 + 10 ante
    expect(main.winners).toEqual(["p1"]);
    expect(side.winners).toEqual(["p2"]);
    expect(s.players.reduce((t, p) => t + p.stack, 0)).toBe(1600);
  });

  it("a big blind too short for the ante posts what it can", () => {
    const s = withAnte([1000, 1000, 15]);
    expect(s.players[2].allIn).toBe(true);
    expect(s.deadMoney).toBe(5);
  });
});

describe("match with players joining", () => {
  it("records a hand containing a player the match hasn't seen", () => {
    const m = createMatch({ players: seats(1000, 1000), smallBlind: 5, bigBlind: 10, seed: "j" });
    let h = startHand({ matchSeed: "j", handNumber: 1, smallBlind: 5, bigBlind: 10, buttonIndex: 0, players: [...seats(1000, 1000), { id: "new", name: "New", stack: 500 }] });
    while (!h.isComplete) h = applyAction(h, legalActions(h)!.canCheck ? { type: "check" } : { type: "fold" });
    const after = recordHand(m, h);
    expect(after.seats.find((s) => s.id === "new")).toBeTruthy();
  });
});
