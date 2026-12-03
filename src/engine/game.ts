/**
 * No-Limit Hold'em hand engine (2–9 players).
 *
 * Pure functions: every action returns a new HandState, so any point in a
 * hand can be kept for replay. Rules implemented:
 *  - Heads-up blinds/order (button posts SB, acts first preflop, last postflop)
 *  - Min-bet = big blind; min-raise = last full raise increment
 *  - Short all-in raises do not reopen betting to players who already acted
 *  - Uncalled bets returned; side pots; split pots with odd chips going to
 *    the first winner left of the button
 *  - Board run-out when betting is closed by all-ins
 */
import { deckForHand, type Card } from "./cards";
import { evaluate } from "./evaluator";
import type {
  HandConfig,
  HandResult,
  HandState,
  LegalActions,
  LogEntry,
  PlayerAction,
  PlayerState,
  Pot,
  PublicHandState,
  Street,
} from "./types";

// ---------------------------------------------------------------------------
// Positions
// ---------------------------------------------------------------------------

const MIDDLE_LABELS: Record<number, string[]> = {
  0: [],
  1: ["CO"],
  2: ["HJ", "CO"],
  3: ["UTG", "HJ", "CO"],
  4: ["UTG", "LJ", "HJ", "CO"],
  5: ["UTG", "UTG+1", "LJ", "HJ", "CO"],
  6: ["UTG", "UTG+1", "UTG+2", "LJ", "HJ", "CO"],
};

/** Position label for a seat `offset` places clockwise from the button. */
export function positionLabel(numPlayers: number, offset: number): string {
  if (numPlayers === 2) return offset === 0 ? "BTN" : "BB";
  if (offset === 0) return "BTN";
  if (offset === 1) return "SB";
  if (offset === 2) return "BB";
  return MIDDLE_LABELS[numPlayers - 3][offset - 3];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const clone = <T>(x: T): T => structuredClone(x);

export function potSize(state: Pick<HandState, "players" | "deadMoney">): number {
  return state.players.reduce((s, p) => s + p.committedTotal, 0) + (state.deadMoney ?? 0);
}

const live = (p: PlayerState) => !p.folded;
const canAct = (p: PlayerState) => !p.folded && !p.allIn;
const needsToAct = (p: PlayerState, currentBet: number) =>
  canAct(p) && (!p.hasActed || p.committedStreet < currentBet);

/** Seat indices in action order starting after `from`. */
function seatsAfter(n: number, from: number): number[] {
  return Array.from({ length: n }, (_, i) => (from + 1 + i) % n);
}

function sbIndex(state: HandState): number {
  const n = state.players.length;
  const b = state.config.buttonIndex;
  return n === 2 ? b : (b + 1) % n;
}

function bbIndex(state: HandState): number {
  const n = state.players.length;
  const b = state.config.buttonIndex;
  return n === 2 ? (b + 1) % n : (b + 2) % n;
}

function commit(p: PlayerState, amount: number): number {
  const put = Math.min(amount, p.stack);
  p.stack -= put;
  p.committedStreet += put;
  p.committedTotal += put;
  if (p.stack === 0) p.allIn = true;
  return put;
}

function draw(state: HandState, n: number): Card[] {
  return state.deck.splice(0, n);
}

function effectiveStack(state: HandState, p: PlayerState): number {
  const others = state.players.filter((o) => o !== p && live(o)).map((o) => o.stack + o.committedStreet);
  const mine = p.stack + p.committedStreet;
  return Math.min(mine, Math.max(0, ...others));
}

// ---------------------------------------------------------------------------
// Start a hand
// ---------------------------------------------------------------------------

export function startHand(config: HandConfig, options: { deck?: Card[] } = {}): HandState {
  const n = config.players.length;
  if (n < 2 || n > 9) throw new Error("Need 2–9 players");
  if (config.players.some((p) => p.stack <= 0)) throw new Error("All players need chips");
  if (config.buttonIndex < 0 || config.buttonIndex >= n) throw new Error("Bad button index");

  const state: HandState = {
    config: clone(config),
    players: config.players.map((p, i) => ({
      id: p.id,
      name: p.name,
      isHuman: !!p.isHuman,
      seatIndex: i,
      position: positionLabel(n, (i - config.buttonIndex + n) % n),
      startingStack: p.stack,
      stack: p.stack,
      holeCards: [],
      committedStreet: 0,
      committedTotal: 0,
      folded: false,
      allIn: false,
      hasActed: false,
      canRaise: true,
    })),
    board: [],
    // `options.deck` exists for tests/replays only; real hands always use the seeded deck.
    deck: options.deck ? [...options.deck] : deckForHand(config.matchSeed, config.handNumber),
    initialDeck: [],
    street: "preflop",
    toAct: null,
    currentBet: config.bigBlind,
    lastRaiseSize: config.bigBlind,
    log: [],
    isComplete: false,
  };

  state.initialDeck = [...state.deck];

  // Deal two cards each, one at a time, starting left of the button.
  const order = seatsAfter(n, config.buttonIndex);
  for (let round = 0; round < 2; round++) {
    for (const i of order) state.players[i].holeCards.push(...draw(state, 1));
  }

  // Blinds
  const sb = state.players[sbIndex(state)];
  const bb = state.players[bbIndex(state)];
  const sbPut = commit(sb, config.smallBlind);
  state.log.push({ kind: "blind", street: "preflop", playerId: sb.id, blind: "SB", amount: sbPut, isAllIn: sb.allIn });
  const bbPut = commit(bb, config.bigBlind);
  state.log.push({ kind: "blind", street: "preflop", playerId: bb.id, blind: "BB", amount: bbPut, isAllIn: bb.allIn });
  // Big-blind ante: dead money, paid after the blind (so a short big blind keeps its blind live).
  if (config.ante && bb.stack > 0) {
    const put = Math.min(config.ante, bb.stack);
    bb.stack -= put;
    if (bb.stack === 0) bb.allIn = true;
    state.deadMoney = put;
    state.log.push({ kind: "blind", street: "preflop", playerId: bb.id, blind: "ANTE", amount: put, isAllIn: bb.allIn });
  }

  // First to act preflop: after the BB (heads-up that's the button/SB).
  state.toAct = findNextToAct(state, bbIndex(state));
  if (state.toAct === null) return closeStreet(state);
  return state;
}

function findNextToAct(state: HandState, after: number): number | null {
  // If everyone but one has folded, nobody acts.
  if (state.players.filter(live).length <= 1) return null;
  const actors = state.players.filter(canAct);
  // A lone player who can still act only needs to act if facing a bet.
  if (actors.length === 1 && actors[0].committedStreet >= state.currentBet) return null;
  for (const i of seatsAfter(state.players.length, after)) {
    if (needsToAct(state.players[i], state.currentBet)) return i;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Legal actions
// ---------------------------------------------------------------------------

export function legalActions(state: HandState): LegalActions | null {
  if (state.isComplete || state.toAct === null) return null;
  const p = state.players[state.toAct];
  const toCall = Math.max(0, state.currentBet - p.committedStreet);
  const maxTo = p.committedStreet + p.stack;
  const opponentsWhoCanAct = state.players.some((o) => o !== p && canAct(o));
  const facingBet = toCall > 0;

  const canBet = !facingBet && state.currentBet === 0 && p.stack > 0 && opponentsWhoCanAct;
  const canRaise =
    facingBet || state.currentBet > 0
      ? p.canRaise && p.stack > toCall && opponentsWhoCanAct
      : false;

  let minTo = 0;
  if (canBet) minTo = Math.min(state.config.bigBlind, maxTo);
  else if (canRaise) minTo = Math.min(state.currentBet + state.lastRaiseSize, maxTo);

  return {
    canFold: facingBet,
    canCheck: !facingBet,
    canCall: facingBet,
    callAmount: Math.min(toCall, p.stack),
    canBet,
    canRaise,
    minTo,
    maxTo,
  };
}

// ---------------------------------------------------------------------------
// Apply an action
// ---------------------------------------------------------------------------

export class IllegalActionError extends Error {}

/**
 * Apply an action. Returns a new state; with `inPlace` it mutates and returns
 * `prev` instead (used by the background-table simulation, where keeping
 * every intermediate state would be wasted work).
 */
export function applyAction(prev: HandState, action: PlayerAction, opts: { inPlace?: boolean } = {}): HandState {
  const legal = legalActions(prev);
  if (!legal) throw new IllegalActionError("No action pending");
  const state = opts.inPlace ? prev : clone(prev);
  const idx = state.toAct!;
  const p = state.players[idx];

  const potBefore = potSize(state);
  const stackBefore = p.stack;
  const toCallBefore = legal.callAmount;
  const sprBefore = potBefore > 0 ? effectiveStack(state, p) / potBefore : 0;
  let amount = 0;

  switch (action.type) {
    case "fold":
      if (!legal.canFold) throw new IllegalActionError("Cannot fold when you can check");
      p.folded = true;
      break;
    case "check":
      if (!legal.canCheck) throw new IllegalActionError("Cannot check facing a bet");
      break;
    case "call":
      if (!legal.canCall) throw new IllegalActionError("Nothing to call");
      amount = commit(p, legal.callAmount);
      break;
    case "bet":
    case "raise": {
      const isBet = action.type === "bet";
      if (isBet ? !legal.canBet : !legal.canRaise) throw new IllegalActionError(`Cannot ${action.type} now`);
      const to = Math.floor(action.to);
      if (to > legal.maxTo) throw new IllegalActionError(`Max is ${legal.maxTo}`);
      if (to < legal.minTo) throw new IllegalActionError(`Min is ${legal.minTo}`);
      const increment = to - state.currentBet;
      amount = commit(p, to - p.committedStreet);
      if (increment >= state.lastRaiseSize) {
        // Full bet/raise: reopens the action for everyone else.
        state.lastRaiseSize = increment;
        for (const o of state.players) {
          if (o !== p && canAct(o)) {
            o.hasActed = false;
            o.canRaise = true;
          }
        }
      }
      // Incomplete all-in raise: currentBet rises, but betting is not reopened.
      state.currentBet = to;
      break;
    }
  }

  p.hasActed = true;
  p.canRaise = false;

  const potAfter = potSize(state);
  const entry: LogEntry = {
    kind: "action",
    street: state.street,
    playerId: p.id,
    position: p.position,
    action: action.type,
    amount,
    to: p.committedStreet,
    isAllIn: p.allIn,
    potBefore,
    potAfter,
    toCallBefore,
    stackBefore,
    stackAfter: p.stack,
    sprBefore: round2(sprBefore),
  };
  if (toCallBefore > 0) entry.potOdds = round2(toCallBefore / (potBefore + toCallBefore));
  if (action.type === "bet" || action.type === "raise") {
    // Increment over a call, as a fraction of the pot after calling.
    const potIfCalled = potBefore + toCallBefore;
    entry.potFraction = round2((amount - toCallBefore) / potIfCalled);
  }
  state.log.push(entry);

  if (state.players.filter(live).length === 1) return finishHand(state);

  state.toAct = findNextToAct(state, idx);
  if (state.toAct === null) return closeStreet(state);
  return state;
}

const round2 = (x: number) => Math.round(x * 100) / 100;

// ---------------------------------------------------------------------------
// Streets
// ---------------------------------------------------------------------------

const NEXT: Record<Street, Street | null> = { preflop: "flop", flop: "turn", turn: "river", river: null };

function closeStreet(state: HandState): HandState {
  const next = NEXT[state.street];
  if (!next) return finishHand(state);

  for (const p of state.players) {
    p.committedStreet = 0;
    p.hasActed = false;
    p.canRaise = true;
  }
  state.currentBet = 0;
  state.lastRaiseSize = state.config.bigBlind;
  state.street = next;

  draw(state, 1); // burn
  state.board.push(...draw(state, next === "flop" ? 3 : 1));
  state.log.push({ kind: "street", street: next, board: [...state.board], pot: potSize(state) });

  // Postflop, first to act is the first live player left of the button.
  state.toAct = findNextToAct(state, state.config.buttonIndex);
  if (state.toAct === null) return closeStreet(state); // all-in run-out
  return state;
}

// ---------------------------------------------------------------------------
// Finish: uncalled bets, side pots, showdown
// ---------------------------------------------------------------------------

/** Build main/side pots from total contributions. Exported for testing. */
export function buildPots(players: Pick<PlayerState, "id" | "committedTotal" | "folded">[], deadMoney = 0): Pot[] {
  const levels = [...new Set(players.map((p) => p.committedTotal).filter((x) => x > 0))].sort((a, b) => a - b);
  const pots: Pot[] = [];
  let prev = 0;
  for (const level of levels) {
    const amount = players.reduce((s, p) => s + Math.min(p.committedTotal, level) - Math.min(p.committedTotal, prev), 0);
    const eligible = players.filter((p) => !p.folded && p.committedTotal >= level).map((p) => p.id);
    prev = level;
    if (amount === 0) continue;
    const last = pots[pots.length - 1];
    if (eligible.length === 0 && last) {
      last.amount += amount;
    } else if (last && sameSet(last.eligible, eligible)) {
      last.amount += amount;
    } else {
      pots.push({ amount, eligible, winners: [], label: "" });
    }
  }
  if (deadMoney > 0) {
    if (pots.length) pots[0].amount += deadMoney;
    else pots.push({ amount: deadMoney, eligible: players.filter((p) => !p.folded).map((p) => p.id), winners: [], label: "" });
  }
  pots.forEach((pot, i) => (pot.label = i === 0 ? "Main pot" : `Side pot ${i}`));
  return pots;
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

function finishHand(state: HandState): HandState {
  state.toAct = null;

  // Return any uncalled portion of the largest contribution.
  const sorted = [...state.players].sort((a, b) => b.committedTotal - a.committedTotal);
  const excess = sorted[0].committedTotal - (sorted[1]?.committedTotal ?? 0);
  if (excess > 0) {
    sorted[0].committedTotal -= excess;
    sorted[0].committedStreet = Math.max(0, sorted[0].committedStreet - excess);
    sorted[0].stack += excess;
    if (sorted[0].stack > 0) sorted[0].allIn = false;
    state.log.push({ kind: "uncalled", playerId: sorted[0].id, amount: excess });
  }

  const contenders = state.players.filter(live);
  const pots = buildPots(state.players, state.deadMoney ?? 0);
  const wentToShowdown = contenders.length > 1;
  const n = state.players.length;
  const leftOfButton = seatsAfter(n, state.config.buttonIndex);

  const values = new Map<string, ReturnType<typeof evaluate>>();
  if (wentToShowdown) {
    // Reveal in order, starting left of the button (training mode: all live hands shown).
    for (const i of leftOfButton) {
      const p = state.players[i];
      if (!live(p)) continue;
      const v = evaluate([...p.holeCards, ...state.board]);
      values.set(p.id, v);
      state.log.push({ kind: "showdown", playerId: p.id, cards: [...p.holeCards], description: v.description, best5: v.best5 });
    }
  }

  pots.forEach((pot, potIndex) => {
    let winners: string[];
    if (!wentToShowdown) {
      winners = [contenders[0].id];
    } else {
      const best = Math.max(...pot.eligible.map((id) => values.get(id)!.score));
      winners = pot.eligible.filter((id) => values.get(id)!.score === best);
    }
    // Order winners from left of button for odd-chip allocation.
    const ordered = leftOfButton.map((i) => state.players[i].id).filter((id) => winners.includes(id));
    pot.winners = ordered;
    const share = Math.floor(pot.amount / ordered.length);
    let odd = pot.amount - share * ordered.length;
    for (const id of ordered) {
      const win = share + (odd > 0 ? 1 : 0);
      if (odd > 0) odd--;
      state.players.find((p) => p.id === id)!.stack += win;
      state.log.push({
        kind: "award",
        playerId: id,
        amount: win,
        potIndex,
        potLabel: pot.label,
        description: values.get(id)?.description,
      });
    }
  });

  const net: Record<string, number> = {};
  for (const p of state.players) net[p.id] = p.stack - p.startingStack;

  state.result = { pots, net, wentToShowdown };
  state.isComplete = true;
  return state;
}

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

/**
 * The only thing a bot ever receives. Other players' hole cards are removed
 * (unless shown at showdown) and the deck is stripped entirely.
 */
export function publicView(state: HandState, viewerId: string): PublicHandState {
  const shown = new Set(
    state.log.filter((e): e is Extract<LogEntry, { kind: "showdown" }> => e.kind === "showdown").map((e) => e.playerId),
  );
  const { deck: _deck, initialDeck: _initial, players, ...rest } = clone(state);
  const legal = state.toAct !== null && state.players[state.toAct].id === viewerId ? legalActions(state) : null;
  // The match seed would let a bot rebuild the deck, so it never leaves the engine.
  rest.config.matchSeed = "";
  return {
    ...rest,
    viewerId,
    pot: potSize(state),
    legal,
    players: players.map((p) => ({
      ...p,
      holeCards: p.id === viewerId || shown.has(p.id) ? p.holeCards : null,
    })),
  };
}

export function currentPlayer(state: HandState): PlayerState | null {
  return state.toAct === null ? null : state.players[state.toAct];
}
