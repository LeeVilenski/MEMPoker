/**
 * A play session: table settings, seats (you + bots), the match, and
 * everything recorded for review. Saved to localStorage so a refresh or
 * closing the tab doesn't lose it.
 */
import type { HandReview } from "@/ai/coach";
import { makeLineup, type ProfileKey } from "@/ai/profiles";
import type { Thought } from "@/ai/rangeBot";
import { createRng, randomSeed } from "@/engine/cards";
import { applyAction } from "@/engine/game";
import { createMatch, dealNextHand, recordHand, type MatchState } from "@/engine/match";
import type { HandState, PlayerAction } from "@/engine/types";

export const HERO_ID = "you";
export const SMALL_BLIND = 5;
export const BIG_BLIND = 10;

export interface Settings {
  players: number;
  stackBB: number;
  mix: "mixed" | "solid";
  showStyles: boolean;
  speed: "normal" | "fast";
  hud: boolean;
}

export const DEFAULT_SETTINGS: Settings = { players: 6, stackBB: 100, mix: "mixed", showStyles: false, speed: "normal", hud: true };

export interface SeatInfo {
  id: string;
  name: string;
  isHuman: boolean;
  profile?: ProfileKey;
  /** The bot's own mixing seed. Unrelated to (and never told) the deck seed. */
  seed?: string;
}

export interface Session {
  version: 2;
  settings: Settings;
  seats: SeatInfo[];
  match: MatchState;
  hand: HandState | null;
  thoughts: Record<number, Record<number, Thought>>;
  reviews: Record<number, HandReview>;
  rebuys: Record<string, number>;
  seedRevealed: boolean;
  commitment: string;
}

export function createSession(settings: Settings): Session {
  const rng = createRng(randomSeed());
  const lineup = makeLineup(settings.players - 1, settings.mix, rng);
  const stack = settings.stackBB * BIG_BLIND;
  // Seat you somewhere random so you don't always start in the same spot.
  const heroSeat = Math.floor(rng() * settings.players);
  const seats: SeatInfo[] = lineup.map((b, i) => ({ id: `bot${i}`, name: b.name, isHuman: false, profile: b.profile, seed: randomSeed(8) }));
  seats.splice(heroSeat, 0, { id: HERO_ID, name: "You", isHuman: true });

  const match = createMatch({
    seed: randomSeed(),
    smallBlind: SMALL_BLIND,
    bigBlind: BIG_BLIND,
    players: seats.map((s) => ({ id: s.id, name: s.name, stack, isHuman: s.isHuman })),
  });
  const dealt = dealNextHand(match);
  return {
    version: 2,
    settings,
    seats,
    match: dealt.match,
    hand: dealt.hand,
    thoughts: {},
    reviews: {},
    rebuys: {},
    seedRevealed: false,
    commitment: "",
  };
}

/** Apply a move (yours or a bot's) and record the hand when it finishes. */
export function applyMove(s: Session, action: PlayerAction, thought?: Thought): Session {
  if (!s.hand) return s;
  const logIndex = s.hand.log.length;
  const hand = applyAction(s.hand, action);
  const n = hand.config.handNumber;
  const thoughts = thought ? { ...s.thoughts, [n]: { ...s.thoughts[n], [logIndex]: thought } } : s.thoughts;
  const match = hand.isComplete ? recordHand(s.match, hand) : s.match;
  return { ...s, hand, thoughts, match };
}

export function heroBust(s: Session): boolean {
  return (s.match.seats.find((x) => x.id === HERO_ID)?.stack ?? 0) <= 0;
}

/** Deal the next hand. Busted bots rebuy automatically; you rebuy via `rebuyHero`. */
export function nextHand(s: Session): Session {
  if (heroBust(s)) return s;
  const stack = s.settings.stackBB * BIG_BLIND;
  const match = structuredClone(s.match);
  const rebuys = { ...s.rebuys };
  for (const seat of match.seats) {
    if (seat.stack <= 0 && seat.id !== HERO_ID) {
      seat.stack = stack;
      rebuys[seat.id] = (rebuys[seat.id] ?? 0) + 1;
    }
  }
  match.isOver = false;
  const dealt = dealNextHand(match);
  return { ...s, match: dealt.match, hand: dealt.hand, rebuys };
}

export function rebuyHero(s: Session): Session {
  const match = structuredClone(s.match);
  match.seats.find((x) => x.id === HERO_ID)!.stack = s.settings.stackBB * BIG_BLIND;
  return nextHand({ ...s, match, rebuys: { ...s.rebuys, [HERO_ID]: (s.rebuys[HERO_ID] ?? 0) + 1 } });
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

const KEY = "mempoker.session.v2";
const KEEP_THOUGHTS_FOR = 60; // hands

export function saveSession(s: Session | null) {
  try {
    if (!s) {
      localStorage.removeItem(KEY);
      return;
    }
    const latest = s.hand?.config.handNumber ?? 0;
    const thoughts = Object.fromEntries(
      Object.entries(s.thoughts).filter(([n]) => Number(n) > latest - KEEP_THOUGHTS_FOR),
    );
    localStorage.setItem(KEY, JSON.stringify({ ...s, thoughts }));
  } catch {
    // Storage full or unavailable: carry on without saving.
  }
}

export function loadSession(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session;
    return s.version === 2 ? s : null;
  } catch {
    return null;
  }
}
