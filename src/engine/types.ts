import type { Card } from "./cards";

export type Street = "preflop" | "flop" | "turn" | "river";
export type ActionType = "fold" | "check" | "call" | "bet" | "raise";

/** For bet/raise, `to` is the total the player will have committed on this street. */
export type PlayerAction =
  | { type: "fold" }
  | { type: "check" }
  | { type: "call" }
  | { type: "bet"; to: number }
  | { type: "raise"; to: number };

export interface SeatConfig {
  id: string;
  name: string;
  stack: number;
  isHuman?: boolean;
}

export interface HandConfig {
  matchSeed: string;
  handNumber: number;
  smallBlind: number;
  bigBlind: number;
  /** Big-blind ante (tournament style): paid by the big blind as dead money. */
  ante?: number;
  /** Index into `players` of the dealer button. */
  buttonIndex: number;
  /** Players in seat order (clockwise). All must have stack > 0. */
  players: SeatConfig[];
}

export interface PlayerState {
  id: string;
  name: string;
  isHuman: boolean;
  seatIndex: number;
  position: string;
  startingStack: number;
  stack: number;
  holeCards: Card[];
  /** Chips committed on the current street. */
  committedStreet: number;
  /** Chips committed over the whole hand. */
  committedTotal: number;
  folded: boolean;
  allIn: boolean;
  /** Has acted since the last full bet/raise (or since the street began). */
  hasActed: boolean;
  /** May still raise on this street (false after facing only an incomplete all-in raise). */
  canRaise: boolean;
}

export type LogEntry =
  | {
      kind: "blind";
      street: "preflop";
      playerId: string;
      blind: "SB" | "BB" | "ANTE";
      amount: number;
      isAllIn: boolean;
    }
  | {
      kind: "action";
      street: Street;
      playerId: string;
      position: string;
      action: ActionType;
      /** Chips the player put in with this action. */
      amount: number;
      /** Player's street total after the action. */
      to: number;
      isAllIn: boolean;
      potBefore: number;
      potAfter: number;
      toCallBefore: number;
      stackBefore: number;
      stackAfter: number;
      /** Effective stack-to-pot ratio facing the decision. */
      sprBefore: number;
      /** Fraction of the pot the bet/raise increment represented (bets/raises only). */
      potFraction?: number;
      /** Pot odds offered (call / (pot + call)) when facing a bet. */
      potOdds?: number;
    }
  | { kind: "street"; street: Street; board: Card[]; pot: number }
  | { kind: "uncalled"; playerId: string; amount: number }
  | { kind: "showdown"; playerId: string; cards: Card[]; description: string; best5: Card[] }
  | { kind: "award"; playerId: string; amount: number; potIndex: number; potLabel: string; description?: string };

export interface Pot {
  amount: number;
  eligible: string[];
  winners: string[];
  label: string;
}

export interface HandResult {
  pots: Pot[];
  /** Net chip change per player id for the hand. */
  net: Record<string, number>;
  wentToShowdown: boolean;
}

export interface HandState {
  config: HandConfig;
  players: PlayerState[];
  board: Card[];
  /** Remaining undealt cards. Never exposed in public views. */
  deck: Card[];
  /** The full shuffled deck this hand started with (for replay/review). Never exposed in public views. */
  initialDeck: Card[];
  street: Street;
  /** Index into players of who must act, or null when no action is pending. */
  toAct: number | null;
  currentBet: number;
  /** Dead money in the pot that belongs to no player's contribution (antes). */
  deadMoney?: number;
  /** Size of the last full bet/raise increment on this street. */
  lastRaiseSize: number;
  log: LogEntry[];
  isComplete: boolean;
  result?: HandResult;
}

export interface LegalActions {
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  /** Chips needed to call (capped by stack). */
  callAmount: number;
  canBet: boolean;
  canRaise: boolean;
  /** Minimum legal `to` for a bet/raise (may be all-in for less). */
  minTo: number;
  /** Maximum `to` (all-in). */
  maxTo: number;
}

/**
 * What a bot is allowed to see: everything at the table except other
 * players' hole cards and the undealt deck.
 */
export type PublicPlayerState = Omit<PlayerState, "holeCards"> & { holeCards: Card[] | null };

export interface PublicHandState extends Omit<HandState, "deck" | "initialDeck" | "players"> {
  players: PublicPlayerState[];
  viewerId: string;
  pot: number;
  legal: LegalActions | null;
}
