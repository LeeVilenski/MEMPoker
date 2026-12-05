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
import { startHand } from "@/engine/game";
import {
  bubbleFactorFor,
  createTournament,
  heroAlive,
  heroTable,
  levelsPerDayFor,
  startNextDay as nextDayOf,
  startScheduledBreak as resumeBreakOf,
  tableHandConfig,
  type TournamentState,
} from "@/tournament/field";
import type { Currency } from "@/tournament/presets";
import type { Speed } from "@/tournament/structure";

export const HERO_ID = "you";
export const SMALL_BLIND = 5;
export const BIG_BLIND = 10;

export interface Settings {
  mode: "cash" | "tournament";
  players: number;
  stackBB: number;
  mix: "mixed" | "solid";
  showStyles: boolean;
  speed: "normal" | "fast";
  hud: boolean;
  /** Tournament settings */
  field: number;
  tableSize: number;
  tStackBB: number;
  structure: Speed;
  buyIn: number;
  currency: Currency;
  /** Real paid places (presets); 0 = about 15% of the field. */
  paid: number;
  /** Hands per level (presets); 0 = from the structure. */
  handsPerLevel: number;
  /** Event name when started from a preset. */
  eventName: string;
  /** How the coach and bots explain themselves. */
  explain: "simple" | "detailed";
  /** The live hand helper on your turn: off, hand strength only, or strength plus the suggested play. */
  helper: "off" | "strength" | "suggest";
}

export const DEFAULT_SETTINGS: Settings = {
  mode: "cash",
  players: 6,
  stackBB: 100,
  mix: "mixed",
  showStyles: false,
  speed: "normal",
  hud: true,
  field: 45,
  tableSize: 9,
  tStackBB: 100,
  structure: "standard",
  buyIn: 100,
  currency: "£",
  paid: 0,
  handsPerLevel: 0,
  eventName: "",
  explain: "simple",
  helper: "strength",
};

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
  /** Tournament mode only. */
  tournament?: TournamentState;
  /** Your bubble factor at the start of each hand (tournaments). */
  handRisk?: Record<number, number>;
  /** Tournaments: the rest of the field is still playing this round (runs in the background). */
  roundPending?: boolean;
  /** Hands where you acted with the hand helper on, and the most help you had ("suggest" beats "strength"). */
  helped?: Record<number, "strength" | "suggest">;
  /** Tournaments: who left and who sat down at your table since the last hand. */
  tableChanges?: TableChanges;
  /** Tournaments: the table you played your last hand at, to notice a move. */
  tableId?: number;
}

export interface TableChanges {
  /** The hand these changes lead into. */
  handNumber: number;
  /** Players from your last hand who busted, with their finishing place. */
  busted: { id: string; name: string; place: number }[];
  /** Players moved to another table to balance the tables. */
  movedAway: { id: string; name: string }[];
  /** Players who sat down at your table. */
  joined: { id: string; name: string }[];
  /** You were moved: a whole new table. */
  newTable: boolean;
  /** The new table comes from the redraw at the start of a day. */
  redraw?: number;
}

/** Compare the players at your last hand with the next one's. */
export function tableChangesFor(t: TournamentState, prev: HandState | null, nextIds: string[], handNumber: number, prevTableId?: number): TableChanges | undefined {
  if (!prev) return undefined;
  const before = prev.players.map((p) => p.id);
  const newTable = prevTableId !== undefined && prevTableId !== t.entrants[HERO_ID].tableId;
  const busted: TableChanges["busted"] = [];
  const movedAway: TableChanges["movedAway"] = [];
  for (const id of before) {
    if (nextIds.includes(id)) continue;
    const e = t.entrants[id];
    if (e.place !== undefined) busted.push({ id, name: e.name, place: e.place });
    else if (!newTable) movedAway.push({ id, name: e.name });
  }
  const joined = newTable ? [] : nextIds.filter((id) => !before.includes(id)).map((id) => ({ id, name: t.entrants[id].name }));
  if (!busted.length && !movedAway.length && !joined.length && !newTable) return undefined;
  return { handNumber, busted, movedAway, joined, newTable };
}

export function createSession(settings: Settings): Session {
  if (settings.mode === "tournament") return createTournamentSession(settings);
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
  if (!hand.isComplete) return { ...s, hand, thoughts };
  const match = recordHand(s.match, hand);
  // Tournaments: the rest of the field plays its hand in the background (see useSession),
  // followed by eliminations and table moves.
  return { ...s, hand, thoughts, match, roundPending: !!s.tournament };
}

// ---------------------------------------------------------------------------
// Tournaments
// ---------------------------------------------------------------------------

export function createTournamentSession(settings: Settings): Session {
  const seed = randomSeed();
  const t = createTournament({
    field: settings.field,
    tableSize: settings.tableSize,
    startingStack: settings.tStackBB * 200,
    speed: settings.structure,
    buyIn: settings.buyIn,
    mix: settings.mix,
    seed,
    name: settings.eventName || undefined,
    currency: settings.currency,
    paid: settings.paid || undefined,
    handsPerLevel: settings.handsPerLevel || undefined,
    // Real events run over several days; custom tournaments are played in one sitting.
    levelsPerDay: settings.eventName && settings.handsPerLevel ? levelsPerDayFor(settings.handsPerLevel) : undefined,
    breakEveryLevels: settings.eventName ? 2 : undefined,
    breakDurationMinutes: 15,
  });
  const table = heroTable(t);
  const match = createMatch({
    seed,
    smallBlind: 100,
    bigBlind: 200,
    players: table.seats.filter((x): x is string => !!x).map((id) => ({ id, name: t.entrants[id].name, stack: t.entrants[id].stack, isHuman: id === HERO_ID })),
  });
  const base: Session = {
    version: 2,
    settings,
    seats: [],
    match,
    hand: null,
    thoughts: {},
    reviews: {},
    rebuys: {},
    seedRevealed: false,
    commitment: "",
    tournament: t,
    handRisk: {},
  };
  return dealTournamentHand(base);
}

/** Seat info for everyone in the tournament (names, styles, bot seeds). */
export function tournamentSeats(t: TournamentState): SeatInfo[] {
  return Object.values(t.entrants).map((e) => ({
    id: e.id,
    name: e.name,
    isHuman: e.id === t.heroId,
    profile: e.id === t.heroId ? undefined : e.profile,
    seed: `${t.config.seed}/${e.id}`,
  }));
}

function dealTournamentHand(s: Session): Session {
  // At the end of a day nobody deals until you come back tomorrow (startNextDay).
  if (!s.tournament || s.roundPending || !heroAlive(s.tournament) || s.tournament.finished || s.tournament.dayBreak || s.tournament.scheduledBreak) return s;
  const t = structuredClone(s.tournament);
  const table = heroTable(t);
  const handNumber = s.match.handNumber + 1;
  const config = tableHandConfig(t, table, handNumber, s.match.seed);
  if (config.players.length < 2) return { ...s, tournament: t };
  const hand = startHand(config);
  const tableChanges = tableChangesFor(t, s.hand, config.players.map((p) => p.id), handNumber, s.tableId);
  const others = config.players.map((p) => p.id).filter((id) => id !== HERO_ID);
  const risk = bubbleFactorFor(t, HERO_ID, others);
  return {
    ...s,
    tournament: t,
    hand,
    match: { ...s.match, handNumber },
    handRisk: { ...s.handRisk, [handNumber]: risk },
    tableChanges,
    tableId: table.id,
  };
}

/** Come back for the next day of a multi-day event and deal its first hand. */
export function resumeScheduledBreak(s: Session): Session {
  if (!s.tournament?.scheduledBreak) return s;
  return dealTournamentHand({ ...s, tournament: resumeBreakOf(s.tournament) });
}

export function startNextDay(s: Session): Session {
  if (!s.tournament?.dayBreak) return s;
  const day = s.tournament.dayBreak.day + 1;
  const next = dealTournamentHand({ ...s, tournament: nextDayOf(s.tournament) });
  const c = next.tableChanges;
  return c?.newTable && c.handNumber === next.hand?.config.handNumber ? { ...next, tableChanges: { ...c, redraw: day } } : next;
}

export function heroBust(s: Session): boolean {
  if (s.tournament) return !heroAlive(s.tournament);
  return (s.match.seats.find((x) => x.id === HERO_ID)?.stack ?? 0) <= 0;
}

/** Deal the next hand. Busted bots rebuy automatically; you rebuy via `rebuyHero`. */
export function nextHand(s: Session): Session {
  if (s.tournament) return dealTournamentHand(s);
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
    if (s.version !== 2) return null;
    s.settings = { ...DEFAULT_SETTINGS, ...s.settings };
    return s;
  } catch {
    return null;
  }
}

/** A portable, complete save file. Unlike the browser autosave, this can be kept and restored later or on another device. */
export interface SessionSaveFile {
  app: "MEMPoker";
  saveVersion: 1;
  savedAt: string;
  session: Session;
}

export function serializeSessionSave(session: Session): string {
  const save: SessionSaveFile = {
    app: "MEMPoker",
    saveVersion: 1,
    savedAt: new Date().toISOString(),
    session,
  };
  return JSON.stringify(save, null, 2);
}

/** Parse and minimally validate a portable save before allowing it to replace the current game. */
export function parseSessionSave(raw: string): Session {
  const parsed = JSON.parse(raw) as Partial<SessionSaveFile>;
  if (parsed.app !== "MEMPoker" || parsed.saveVersion !== 1 || !parsed.session) {
    throw new Error("This isn't a recognised MEMPoker save file.");
  }
  const s = parsed.session;
  if (
    s.version !== 2 ||
    !s.settings ||
    !s.match ||
    !Array.isArray(s.match.hands) ||
    !Array.isArray(s.match.seats) ||
    !s.hand ||
    !s.hand.config ||
    !Array.isArray(s.hand.players) ||
    !Array.isArray(s.hand.log)
  ) {
    throw new Error("The save file is incomplete or uses an unsupported game version.");
  }
  return { ...s, settings: { ...DEFAULT_SETTINGS, ...s.settings } } as Session;
}

export interface HelpGroup {
  hands: number;
  decisions: number;
  /** Decisions the coach marked as a mistake or small mistake. */
  mistakes: number;
}

/**
 * Your coached decisions split by whether the hand helper was on: so you can
 * see if you're learning (fewer mistakes without help over time), not just
 * following suggestions.
 */
export function helpSplit(s: Pick<Session, "reviews" | "helped">): { off: HelpGroup; strength: HelpGroup; suggest: HelpGroup } {
  const out = {
    off: { hands: 0, decisions: 0, mistakes: 0 },
    strength: { hands: 0, decisions: 0, mistakes: 0 },
    suggest: { hands: 0, decisions: 0, mistakes: 0 },
  };
  for (const [n, r] of Object.entries(s.reviews)) {
    if (!r.decisions.length) continue;
    const g = out[s.helped?.[Number(n)] ?? "off"];
    g.hands++;
    g.decisions += r.decisions.length;
    g.mistakes += r.decisions.filter((d) => d.verdict === "mistake" || d.verdict === "small-mistake").length;
  }
  return out;
}
