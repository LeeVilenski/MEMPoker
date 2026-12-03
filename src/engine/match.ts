/**
 * A match: a sequence of hands with a rotating button, stacks carried over,
 * and a committed seed revealed at the end so the deal can be verified.
 */
import { randomSeed } from "./cards";
import { startHand } from "./game";
import type { HandState, SeatConfig } from "./types";

export interface MatchConfig {
  players: SeatConfig[];
  smallBlind: number;
  bigBlind: number;
  seed?: string;
}

export interface MatchState {
  seed: string;
  smallBlind: number;
  bigBlind: number;
  /** All seats, including busted ones (stack 0). */
  seats: SeatConfig[];
  /** Index into `seats` of the button for the most recent hand. */
  buttonSeat: number;
  handNumber: number;
  hands: HandState[];
  isOver: boolean;
}

export function createMatch(config: MatchConfig): MatchState {
  return {
    seed: config.seed ?? randomSeed(),
    smallBlind: config.smallBlind,
    bigBlind: config.bigBlind,
    seats: structuredClone(config.players),
    buttonSeat: -1,
    handNumber: 0,
    hands: [],
    isOver: false,
  };
}

function nextLiveSeat(seats: SeatConfig[], from: number): number {
  for (let i = 1; i <= seats.length; i++) {
    const s = (from + i) % seats.length;
    if (seats[s].stack > 0) return s;
  }
  return -1;
}

/** Deal the next hand. Returns the updated match and the new hand. */
export function dealNextHand(prev: MatchState): { match: MatchState; hand: HandState } {
  if (prev.isOver) throw new Error("Match is over");
  const match = structuredClone(prev);
  const button = nextLiveSeat(match.seats, match.buttonSeat);
  match.buttonSeat = button;
  match.handNumber += 1;

  const live = match.seats.map((s, i) => ({ s, i })).filter(({ s }) => s.stack > 0);
  const hand = startHand({
    matchSeed: match.seed,
    handNumber: match.handNumber,
    smallBlind: match.smallBlind,
    bigBlind: match.bigBlind,
    buttonIndex: live.findIndex(({ i }) => i === button),
    players: live.map(({ s }) => s),
  });
  return { match, hand };
}

/** Record a finished hand: update stacks and check for a winner. */
export function recordHand(prev: MatchState, hand: HandState): MatchState {
  if (!hand.isComplete) throw new Error("Hand not complete");
  const match = structuredClone(prev);
  for (const p of hand.players) {
    const seat = match.seats.find((s) => s.id === p.id);
    // Players can join mid-match (tournament table moves).
    if (seat) seat.stack = p.stack;
    else match.seats.push({ id: p.id, name: p.name, stack: p.stack, isHuman: p.isHuman });
  }
  match.hands.push(hand);
  match.isOver = match.seats.filter((s) => s.stack > 0).length < 2;
  return match;
}
