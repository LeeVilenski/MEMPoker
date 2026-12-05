/**
 * Multi-table tournament field.
 *
 * You play your table for real. Every time you play a hand, every other
 * table also plays one hand with the fast sim bots, so the field shrinks,
 * tables break, players get moved, and the bubble arrives at a realistic pace.
 */
import { PROFILE_KEYS, type ProfileKey } from "@/ai/profiles";
import { createRng, type Rng } from "@/engine/cards";
import { applyAction, startHand } from "@/engine/game";
import type { HandConfig, HandState } from "@/engine/types";
import { simDecide, type SimContext } from "./simBot";
import type { Currency } from "./presets";
import { blindLevels, bubbleFactorApprox, bubbleFactorICM, paidPlaces, payouts, SPEEDS, type Level, type Speed } from "./structure";

export interface TournamentConfig {
  field: number;
  tableSize: number;
  startingStack: number;
  speed: Speed;
  buyIn: number;
  mix: "mixed" | "solid";
  seed: string;
  /** Event name (presets), e.g. "WSOP Main Event". */
  name?: string;
  currency?: Currency;
  /** Real number of paid places, if known; otherwise ~15%. */
  paid?: number;
  /** Overrides the structure's hands per level. */
  handsPerLevel?: number;
  /**
   * Live events play over several days: after this many levels everyone bags
   * their chips and comes back tomorrow. Unset for one-sitting tournaments.
   */
  levelsPerDay?: number;
  /** Live-event breaks after this many completed levels (e.g. every 2 levels). */
  breakEveryLevels?: number;
  /** Announced length of each scheduled break. */
  breakDurationMinutes?: number;
}

export interface Entrant {
  id: string;
  name: string;
  profile: ProfileKey;
  stack: number;
  tableId: number;
  seat: number;
  place?: number;
  prize?: number;
}

export interface SimTable {
  id: number;
  /** Display number for this seating draw; internal id remains stable for simulation. */
  number?: number;
  seats: (string | null)[];
  /** Seat index of the button, or -1 before the first hand. */
  button: number;
}

export interface FeedItem {
  hand: number;
  kind: "bust" | "level" | "move" | "bubble" | "final" | "money" | "info" | "chip-leader";
  text: string;
}

export interface HistoryPoint {
  hand: number;
  stack: number;
  avg: number;
  left: number;
  level: number;
}

export interface TournamentState {
  config: TournamentConfig;
  levels: Level[];
  levelIndex: number;
  handsAtLevel: number;
  /** Rounds played (each round = one hand at every table). */
  round: number;
  entrants: Record<string, Entrant>;
  tables: SimTable[];
  heroId: string;
  prizes: number[];
  remaining: number;
  feed: FeedItem[];
  history: HistoryPoint[];
  finished: boolean;
  /** Set when a (scheduled) level increase will apply from the next hand. */
  levelUpNext?: boolean;
  /** Hand-for-hand play on the money bubble: every table plays one hand at a time. */
  handForHand?: boolean;
  /** Set during an in-event scheduled break until play resumes. */
  scheduledBreak?: ScheduledBreak;
  /** Set at the end of a playing day (multi-day events) until you start the next day. */
  dayBreak?: DayBreak;
  /** Players left when the current day started. */
  dayStartRemaining?: number;
}

export interface ScheduledBreak {
  afterLevel: number;
  durationMinutes: number;
}

export interface DayBreak {
  /** The day that just finished (1 = Day 1). */
  day: number;
  /** Players left when it started, and now. */
  startRemaining: number;
  remaining: number;
  /** Your bagged stack and place in the chip counts. */
  stack: number;
  rank: number;
  average: number;
}

/** Which day of a multi-day event it is (1 for single-day tournaments). */
export function dayOf(t: Pick<TournamentState, "config" | "levelIndex">): number {
  const per = t.config.levelsPerDay;
  return per ? Math.floor(t.levelIndex / per) + 1 : 1;
}

/** Levels left in today's play, or undefined for single-day tournaments. */
export function levelsLeftToday(t: Pick<TournamentState, "config" | "levelIndex">): number | undefined {
  const per = t.config.levelsPerDay;
  return per ? per - (t.levelIndex % per) : undefined;
}

/** Live play: about ten hours a day. Levels per day for an event with this many hands per two-hour level-equivalent. */
export function levelsPerDayFor(handsPerLevel: number): number {
  // 24 hands ≈ a 2-hour level (see presets), so a 10-hour day is about 120 hands.
  return Math.max(1, Math.round(120 / handsPerLevel));
}

/** Come back tomorrow: clear the day break so dealing can continue. */
export function startScheduledBreak(prev: TournamentState): TournamentState {
  const b = prev.scheduledBreak;
  if (!b) return prev;
  const t = structuredClone(prev);
  t.scheduledBreak = undefined;
  t.feed.push({ hand: t.round, kind: "info", text: `Play resumes after the ${b.durationMinutes}-minute break. Level ${currentLevel(t).level} continues.` });
  return t;
}

export function startNextDay(prev: TournamentState): TournamentState {
  if (!prev.dayBreak) return prev;
  const t = structuredClone(prev);
  t.dayBreak = undefined;
  t.dayStartRemaining = t.remaining;
  // Each new day starts with a fresh draw for seats: everyone moves to a new table.
  // New table ids, so nothing carries over from yesterday's tables.
  const alive = Object.values(t.entrants).filter((e) => e.place === undefined).map((e) => e.id);
  const firstId = Math.max(-1, ...t.tables.map((x) => x.id)) + 1;
  t.tables = drawSeats(alive, t.config.tableSize, createRng(`${t.config.seed}/day/${dayOf(t)}`), t.entrants, firstId);
  t.feed.push({ hand: t.round, kind: "info", text: `Day ${dayOf(t)} begins: ${t.remaining.toLocaleString()} players return, and seats are redrawn.` });
  return t;
}

const FIRST = ["Dave", "Priya", "Marco", "Sian", "Kofi", "Hannah", "Tomasz", "Aisha", "Gareth", "Mei", "Olu", "Bex", "Rhys", "Nina", "Callum", "Yusuf", "Jess", "Arjun", "Leah", "Sam", "Ines", "Femi", "Kate", "Luis", "Zara", "Owen", "Chloe", "Raj", "Ellie", "Ben", "Ana", "Jamal", "Grace", "Mo", "Freya", "Dan", "Lena", "Tariq", "Holly", "Ivan", "Amir", "Beth", "Carlos", "Dina", "Eli", "Fatima", "Gus", "Hana", "Isaac", "Jo", "Kai", "Lola", "Max", "Noor", "Oscar", "Pia", "Quinn", "Rosa", "Seb", "Tess", "Uma", "Vik", "Wren", "Xavi", "Yara", "Zack", "Alba", "Bruno", "Cleo", "Dev", "Elsa", "Finn", "Gia", "Hugo", "Ida", "Jack", "Kira", "Leo", "Mara", "Ned", "Ola", "Paul", "Rae", "Sol", "Theo", "Una", "Vera", "Will", "Yuki", "Ziggy", "Abe", "Bea", "Cal", "Dot", "Emi", "Flo", "Gil", "Hal", "Ivy", "Joy"];

/** Short surnames, so full names still fit on a seat. FIRST × LAST covers the 10,000-player maximum. */
const LAST = ["Adams", "Baker", "Clark", "Davis", "Evans", "Fox", "Green", "Hall", "Hill", "James", "King", "Lee", "Moore", "Nash", "Owens", "Price", "Quinn", "Reid", "Shaw", "Turner", "Vance", "Walsh", "Young", "Ahmed", "Bell", "Cole", "Diaz", "Ellis", "Ford", "Gray", "Hart", "Iqbal", "Jones", "Kaur", "Lopez", "Mills", "Nolan", "Okafor", "Patel", "Rossi", "Silva", "Tan", "Usman", "Vega", "Wood", "Yates", "Zhou", "Banks", "Chen", "Doyle", "Egan", "Flynn", "Grant", "Hayes", "Ito", "Jain", "Kim", "Lane", "Marsh", "Ng", "Ortiz", "Park", "Rees", "Sato", "Todd", "Ueda", "Voss", "West", "Xu", "Ali", "Boyd", "Cruz", "Dunn", "Eze", "Frost", "Gill", "Hunt", "Ivey", "Kerr", "Lowe", "Mann", "Nunez", "Oakes", "Pike", "Ray", "Sims", "Tate", "Wade", "York", "Burke", "Crane", "Dale", "Fry", "Hale", "Kent", "Lam", "Moss", "Page", "Rowe", "Stone"];

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export function formatMoney(x: number, currency: Currency = "£"): string {
  return `${currency}${Math.round(x).toLocaleString("en-GB")}`;
}

/** Hands per blind level for this tournament. */
export const levelHands = (t: Pick<TournamentState, "config">) => t.config.handsPerLevel ?? SPEEDS[t.config.speed].handsPerLevel;

const money = (t: TournamentState, x: number) => formatMoney(x, t.config.currency);

/**
 * Random seating, tables filled as evenly as possible (the opening draw, and
 * the redraw at the start of each day). Table ids start at `firstId`.
 */
function drawSeats(ids: string[], tableSize: number, rng: Rng, entrants: Record<string, Entrant>, firstId: number): SimTable[] {
  const shuffled = ids.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const numTables = Math.ceil(ids.length / tableSize);
  const tables: SimTable[] = Array.from({ length: numTables }, (_, k) => ({ id: firstId + k, number: k + 1, seats: Array(tableSize).fill(null), button: -1 }));
  shuffled.forEach((id, k) => {
    const t = tables[k % numTables];
    const seat = Math.floor(k / numTables);
    t.seats[seat] = id;
    entrants[id].tableId = t.id;
    entrants[id].seat = seat;
  });
  return tables;
}

export function createTournament(config: TournamentConfig, heroName = "You", heroId = "you"): TournamentState {
  const rng = createRng(`${config.seed}/setup`);
  const n = config.field;
  const ids: string[] = [heroId];
  const entrants: Record<string, Entrant> = {
    [heroId]: { id: heroId, name: heroName, profile: "tag", stack: config.startingStack, tableId: 0, seat: 0 },
  };
  const pool: ProfileKey[] = ["tag", "tag", "rock", "lag", "station", "maniac", "tag", "rock", "station"];
  // Small fields use first names only; bigger fields use full names. Names are
  // drawn without replacement, so nobody shares a name or needs a number.
  const opponents = n - 1;
  const firstOnly = opponents <= FIRST.length;
  const total = firstOnly ? FIRST.length : FIRST.length * LAST.length;
  const order = Array.from({ length: total }, (_, k) => k);
  const nameRng = createRng(`${config.seed}/names`);
  for (let k = 0; k < Math.min(opponents, total); k++) {
    const j = k + Math.floor(nameRng() * (total - k));
    [order[k], order[j]] = [order[j], order[k]];
  }
  const nameAt = (k: number) =>
    firstOnly ? FIRST[order[k]] : `${FIRST[order[k] % FIRST.length]} ${LAST[Math.floor(order[k] / FIRST.length)]}`;
  for (let i = 1; i < n; i++) {
    // Only a field bigger than every name combination (never, with the 10,000 cap) repeats a name.
    const name = i - 1 < total ? nameAt(i - 1) : `${nameAt((i - 1) % total)} ${Math.floor((i - 1) / total) + 1}`;
    const profile = config.mix === "solid" ? "tag" : pool[Math.floor(rng() * pool.length)] ?? PROFILE_KEYS[0];
    const id = `e${i}`;
    entrants[id] = { id, name, profile, stack: config.startingStack, tableId: 0, seat: 0 };
    ids.push(id);
  }

  const tables = drawSeats(ids, config.tableSize, rng, entrants, 0);

  const levels = blindLevels(60);
  return {
    config,
    levels,
    levelIndex: 0,
    handsAtLevel: 0,
    round: 0,
    entrants,
    tables,
    heroId,
    prizes: payouts(n, config.buyIn, config.paid),
    remaining: n,
    feed: [
      {
        hand: 0,
        kind: "info",
        text: `${config.name ? `${config.name}: ` : ""}${n.toLocaleString()} players, ${(config.paid ?? paidPlaces(n)).toLocaleString()} paid. Prize pool ${formatMoney(n * config.buyIn, config.currency)}.`,
      },
      ...(n <= config.tableSize ? [{ hand: 0, kind: "final" as const, text: `Final table: all ${n} players are seated at Table 1.` }] : []),
    ],
    history: [{ hand: 0, stack: config.startingStack, avg: config.startingStack, left: n, level: 1 }],
    finished: false,
  };
}

export const currentLevel = (t: TournamentState) => t.levels[Math.min(t.levelIndex, t.levels.length - 1)];
export const heroTable = (t: TournamentState) => t.tables.find((x) => x.id === t.entrants[t.heroId].tableId)!;
/** Your table, or null once you're out. */
const heroTableOrNull = (t: TournamentState) => (t.entrants[t.heroId].place === undefined ? (t.tables.find((x) => x.id === t.entrants[t.heroId].tableId) ?? null) : null);
export const heroAlive = (t: TournamentState) => t.entrants[t.heroId].place === undefined;
export const totalChips = (t: TournamentState) => t.config.field * t.config.startingStack;
export const averageStack = (t: TournamentState) => totalChips(t) / Math.max(1, t.remaining);

function moveButton(table: SimTable, t: TournamentState) {
  const n = table.seats.length;
  for (let k = 1; k <= n; k++) {
    const s = (table.button + k + n) % n;
    const id = table.seats[s];
    if (id && t.entrants[id].stack > 0) {
      table.button = s;
      return;
    }
  }
}

/** Build the hand config for a table (moves the button first). */
export function tableHandConfig(t: TournamentState, table: SimTable, handNumber: number, matchSeed: string): HandConfig {
  moveButton(table, t);
  const lv = currentLevel(t);
  const occupied = table.seats.map((id, seat) => ({ id, seat })).filter((x): x is { id: string; seat: number } => !!x.id && t.entrants[x.id].stack > 0);
  return {
    matchSeed,
    handNumber,
    smallBlind: lv.sb,
    bigBlind: lv.bb,
    ante: lv.ante,
    buttonIndex: Math.max(0, occupied.findIndex((x) => x.seat === table.button)),
    players: occupied.map(({ id }) => ({ id, name: t.entrants[id].name, stack: t.entrants[id].stack, isHuman: id === t.heroId })),
  };
}

interface Bust {
  id: string;
  startStack: number;
  /** Table the player busted at (filled in by eliminate). */
  tableId?: number;
}

/** Play one hand at a table with sim bots. Mutates stacks; returns busts. */
function simulateTableHand(t: TournamentState, table: SimTable, rng: Rng): Bust[] {
  const live = table.seats.filter((id) => id && t.entrants[id].stack > 0);
  if (live.length < 2) return [];
  const config = tableHandConfig(t, table, t.round, `${t.config.seed}/t${table.id}/r${t.round}`);
  const ids = config.players.map((p) => p.id);
  const ctx: SimContext = {
    bf: Object.fromEntries(ids.map((id) => [id, bubbleFactorFor(t, id, ids.filter((o) => o !== id))])),
    bubble: bubbleCloseness(t),
    avgStack: averageStack(t),
  };
  let s: HandState = startHand(config);
  let guard = 0;
  while (!s.isComplete && guard++ < 200) s = applyAction(s, simDecide(s, rng, ctx), { inPlace: true });
  const busts: Bust[] = [];
  for (const p of s.players) {
    t.entrants[p.id].stack = p.stack;
    if (p.stack === 0) busts.push({ id: p.id, startStack: p.startingStack });
  }
  return busts;
}

function seatOf(t: TournamentState, id: string): { table: SimTable; seat: number } {
  const e = t.entrants[id];
  const table = t.tables.find((x) => x.id === e.tableId)!;
  return { table, seat: e.seat };
}

/**
 * Remove busted players and give them finishing places.
 *
 * Several busts on the same hand at one table: the smaller starting stack
 * finishes lower. During hand-for-hand, players busting on the same hand at
 * different tables tie and split the prize money for those places (as at the
 * WSOP Main Event bubble).
 */
export function eliminate(t: TournamentState, busts: Bust[]) {
  if (!busts.length) return;
  for (const b of busts) b.tableId = t.entrants[b.id].tableId;
  const paid = t.prizes.length;
  const chipLeaderId = standings(t)[0]?.id;
  const tablesInvolved = new Set(busts.map((b) => b.tableId)).size;

  if (t.handForHand && tablesInvolved > 1 && busts.length < t.remaining) {
    const k = busts.length;
    const best = t.remaining - k + 1;
    let pool = 0;
    for (let place = best; place <= t.remaining; place++) pool += t.prizes[place - 1] ?? 0;
    const share = Math.floor(pool / k);
    let remainder = pool - share * k; // odd pounds go to the first players listed
    for (const b of busts) {
      const e = t.entrants[b.id];
      e.place = best;
      e.prize = share + (remainder > 0 ? 1 : 0);
      if (remainder > 0) remainder--;
      e.stack = 0;
      const { table, seat } = seatOf(t, b.id);
      table.seats[seat] = null;
    }
    const wasAbove = t.remaining > paid;
    t.remaining -= k;
    const names = busts.map((b) => (b.id === t.heroId ? "You" : t.entrants[b.id].name));
    const list = names.length === 2 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
    t.feed.push({
      hand: t.round,
      kind: "bust",
      text: `${k === 2 ? "Double" : k === 3 ? "Triple" : `${k}-way`} elimination during hand-for-hand: ${list} tie for ${ordinal(best)}${
        pool ? ` and split ${money(t, pool)} (${money(t, share)} each)` : ""
      }`,
    });
    if (wasAbove && t.remaining <= paid) t.feed.push({ hand: t.round, kind: "bubble", text: `The bubble has burst! Everyone left is in the money.` });
    crownWinner(t);
    return;
  }

  // Smaller starting stack finishes lower when several bust on the same hand.
  busts.sort((a, b) => a.startStack - b.startStack);
  for (const b of busts) {
    if (t.remaining <= 1) break;
    const e = t.entrants[b.id];
    const place = t.remaining;
    e.place = place;
    e.prize = t.prizes[place - 1] ?? 0;
    e.stack = 0;
    const { table, seat } = seatOf(t, b.id);
    table.seats[seat] = null;
    t.remaining--;
    const isHero = b.id === t.heroId;
    const heroSeated = !isHero && table.id === heroTableOrNull(t)?.id;
    // Only report busts that matter to you: your table, the money, or the last 30.
    if (isHero || heroSeated || b.id === chipLeaderId || place <= Math.max(paid, 30) || t.config.field <= 30) {
      t.feed.push({
        hand: t.round,
        kind: "bust",
        text: `${isHero ? "You" : e.name} ${isHero ? "bust" : "busts"} in ${ordinal(place)}${e.prize ? ` (${money(t, e.prize)})` : ""}${heroSeated && !isHero ? " at your table" : ""}${b.id === chipLeaderId && !isHero ? " — the tournament chip leader is eliminated" : ""}`,
      });
    }
    if (place === paid + 1) t.feed.push({ hand: t.round, kind: "bubble", text: `The bubble has burst! Everyone left is in the money.` });
  }
  crownWinner(t);
}

function announceFieldMilestones(t: TournamentState, before: number) {
  if (t.finished) return;
  const milestones = [
    { at: t.config.tableSize, label: "The final table" },
    ...(t.config.field >= 18 ? [
      { at: Math.floor(t.config.field / 2), label: "Half the field" },
      { at: Math.max(t.prizes.length + 1, Math.floor(t.config.field / 10)), label: "The final 10% of the field" },
    ] : []),
    ...(t.config.field >= 100 ? [{ at: 100, label: "The final 100" }] : []),
    ...(t.config.field >= 27 ? [{ at: 27, label: "The final 27 players" }] : []),
    { at: 3, label: "The final three" },
    { at: 2, label: "Heads-up play" },
  ];
  const announced = new Set<number>();
  for (const milestone of milestones) {
    if (announced.has(milestone.at)) continue;
    announced.add(milestone.at);
    if (before > milestone.at && t.remaining <= milestone.at) {
      t.feed.push({ hand: t.round, kind: milestone.at <= 9 ? "final" : "info", text: `${milestone.label}! ${t.remaining.toLocaleString()} players remain in ${t.config.name ?? "the tournament"}.` });
    }
  }
}
function announceChipLeader(t: TournamentState, previous: TournamentState) {
  if (t.finished || t.remaining < 2) return;
  const oldLeader = standings(previous)[0];
  const leader = standings(t)[0];
  if (!leader || leader.id === oldLeader?.id) return;
  const lv = currentLevel(t);
  const bigBlinds = leader.stack / lv.bb;
  const second = standings(t)[1];
  const margin = second ? leader.stack - second.stack : leader.stack;
  t.feed.push({
    hand: t.round,
    kind: "chip-leader",
    text: `${leader.name} takes the tournament chip lead with ${leader.stack.toLocaleString()} (${bigBlinds.toFixed(1)} BB), ${margin.toLocaleString()} ahead of second place.`,
  });
}

function crownWinner(t: TournamentState) {
  if (t.remaining === 1 && !t.finished) {
    const winner = Object.values(t.entrants).find((e) => e.place === undefined)!;
    winner.place = 1;
    winner.prize = t.prizes[0];
    t.finished = true;
    t.feed.push({ hand: t.round, kind: "final", text: `${winner.id === t.heroId ? "You win" : `${winner.name} wins`} the tournament! (${money(t, winner.prize)})` });
  }
}

function seatsFree(table: SimTable) {
  return table.seats.map((id, i) => (id ? -1 : i)).filter((i) => i >= 0);
}
const count = (table: SimTable) => table.seats.filter(Boolean).length;

function movePlayer(t: TournamentState, id: string, to: SimTable, rng: Rng) {
  const { table: from, seat } = seatOf(t, id);
  from.seats[seat] = null;
  const free = seatsFree(to);
  const newSeat = free[Math.floor(rng() * free.length)];
  to.seats[newSeat] = id;
  t.entrants[id].tableId = to.id;
  t.entrants[id].seat = newSeat;
  const hero = heroTableOrNull(t);
  if (id === t.heroId) t.feed.push({ hand: t.round, kind: "move", text: `Your table (Table ${(from.number ?? from.id + 1).toLocaleString()}) has broken. You've moved to Table ${(to.number ?? to.id + 1).toLocaleString()}, Seat ${newSeat + 1}.` });
  else if (hero && to.id === hero.id) t.feed.push({ hand: t.round, kind: "move", text: `${t.entrants[id].name} joins your table in Seat ${newSeat + 1}.` });
  else if (hero && from.id === hero.id) t.feed.push({ hand: t.round, kind: "move", text: `${t.entrants[id].name} moves from your table (Table ${(from.number ?? from.id + 1).toLocaleString()}) to Table ${(to.number ?? to.id + 1).toLocaleString()}.` });
}

/** Break tables and balance players, like a tournament director. */
export function balance(t: TournamentState, rng: Rng) {
  const size = t.config.tableSize;
  const hero = heroTableOrNull(t);
  // Break tables while the field fits on fewer.
  while (t.tables.length > Math.ceil(t.remaining / size)) {
    const candidates = t.tables.filter((x) => x !== hero).sort((a, b) => count(a) - count(b));
    const breaking = candidates[0];
    if (!breaking) break;
    for (const id of breaking.seats.filter((x): x is string => !!x)) {
      const target = t.tables.filter((x) => x !== breaking && seatsFree(x).length).sort((a, b) => count(a) - count(b))[0];
      if (!target) break;
      movePlayer(t, id, target, rng);
    }
    t.tables = t.tables.filter((x) => x !== breaking);
    if (t.tables.length === 1 && t.remaining > 1) {
      t.feed.push({ hand: t.round, kind: "final", text: hero ? "Final table! Everyone left is at your table." : "Final table set." });
    }
  }
  // Balance: no table more than one player bigger than another.
  for (let guard = 0; guard < 50; guard++) {
    const sorted = [...t.tables].sort((a, b) => count(a) - count(b));
    const small = sorted[0];
    const big = sorted[sorted.length - 1];
    if (!small || count(big) - count(small) <= 1) break;
    const movable = big.seats.filter((x): x is string => !!x && x !== t.heroId);
    if (!movable.length) break;
    movePlayer(t, movable[Math.floor(rng() * movable.length)], small, rng);
  }
}

/**
 * Finish a round: apply your table's result (if you played), play every
 * other table, eliminate, rebalance, and move the blinds on.
 */
export function completeRound(prev: TournamentState, heroHand: HandState | null): TournamentState {
  const t: TournamentState = structuredClone(prev);
  const rng = createRng(`${t.config.seed}/round/${t.round}`);
  const busts: Bust[] = [];
  const mine = heroTableOrNull(t);

  if (heroHand && mine) {
    for (const p of heroHand.players) {
      t.entrants[p.id].stack = p.stack;
      if (p.stack === 0) busts.push({ id: p.id, startStack: p.startingStack });
    }
  }
  for (const table of t.tables) {
    if (heroHand && table === mine) continue;
    busts.push(...simulateTableHand(t, table, rng));
  }
  const beforeRemaining = t.remaining;
  eliminate(t, busts);
  if (!t.finished) balance(t, rng);
  announceFieldMilestones(t, beforeRemaining);
  announceChipLeader(t, prev);
  updateHandForHand(t);

  t.round++;
  t.handsAtLevel++;
  if (!t.finished && t.handsAtLevel >= levelHands(t)) {
    const previousLevel = currentLevel(t);
    t.levelIndex++;
    t.handsAtLevel = 0;
    const lv = currentLevel(t);
    const per = t.config.levelsPerDay;
    // End of a playing day: bag and tag. The final table plays to a finish.
    if (per && t.levelIndex % per === 0 && heroAlive(t) && t.tables.length > 1) {
      const rank = standings(t).findIndex((e) => e.id === t.heroId) + 1;
      t.dayBreak = {
        day: t.levelIndex / per,
        startRemaining: t.dayStartRemaining ?? t.config.field,
        remaining: t.remaining,
        stack: t.entrants[t.heroId].stack,
        rank,
        average: averageStack(t),
      };
      t.feed.push({ hand: t.round, kind: "info", text: `End of Day ${t.dayBreak.day}: ${t.remaining.toLocaleString()} players bag their chips.` });
    }
    t.feed.push({ hand: t.round, kind: "level", text: `Level ${lv.level}: blinds ${lv.sb.toLocaleString()}/${lv.bb.toLocaleString()}, ante ${lv.ante.toLocaleString()}` });
    const colourUps = [
      { at: 1000, denomination: 100 },
      { at: 5000, denomination: 500 },
      { at: 25000, denomination: 1000 },
      { at: 100000, denomination: 5000 },
    ];
    for (const colourUp of colourUps) {
      if (previousLevel.bb < colourUp.at && lv.bb >= colourUp.at) {
        t.feed.push({ hand: t.round, kind: "info", text: `Chip colour-up: ${colourUp.denomination.toLocaleString()} chips are being removed from play. A chip race handles any remaining odd chips; your total stack is unchanged.` });
      }
    }
    const breakEvery = t.config.breakEveryLevels;
    if (!t.dayBreak && heroAlive(t) && breakEvery && breakEvery > 0 && t.levelIndex % breakEvery === 0) {
      const durationMinutes = t.config.breakDurationMinutes ?? 15;
      t.scheduledBreak = { afterLevel: previousLevel.level, durationMinutes };
      t.feed.push({ hand: t.round, kind: "info", text: `Scheduled ${durationMinutes}-minute break. Players return for Level ${lv.level}.` });
    }
  }
  t.history.push({ hand: t.round, stack: t.entrants[t.heroId].stack, avg: averageStack(t), left: t.remaining, level: currentLevel(t).level });
  if (t.feed.length > 400) t.feed = t.feed.slice(-400);
  return t;
}

/**
 * Hand-for-hand starts when the field is within one bust per table of the
 * money (so nobody can stall into a min-cash), and ends when the bubble bursts.
 */
function updateHandForHand(t: TournamentState) {
  const paid = t.prizes.length;
  const away = t.remaining - paid;
  const should = t.tables.length > 1 && away > 0 && away <= Math.max(2, t.tables.length);
  if (should && !t.handForHand) {
    t.feed.push({ hand: t.round, kind: "bubble", text: `Hand-for-hand play begins: ${away} from the money. Every table now plays one hand at a time.` });
  }
  t.handForHand = should;
}

/** After you bust: play the rest out with sim bots at every table. */
export function simulateToEnd(prev: TournamentState, maxRounds = 5000): TournamentState {
  let t = prev;
  for (let i = 0; i < maxRounds && !t.finished; i++) t = completeRound(t, null);
  return t;
}

// ---------------------------------------------------------------------------
// Pressure and standings
// ---------------------------------------------------------------------------

/** Players still in, biggest stack first. */
export function standings(t: TournamentState): Entrant[] {
  return Object.values(t.entrants)
    .filter((e) => e.place === undefined)
    .sort((a, b) => b.stack - a.stack);
}

/** Final results, best place first. */
export function results(t: TournamentState): Entrant[] {
  return Object.values(t.entrants)
    .filter((e) => e.place !== undefined)
    .sort((a, b) => a.place! - b.place!);
}

/** 0 when the money is far away, rising to 1 on the bubble; 0 once in the money. */
export function bubbleCloseness(t: TournamentState): number {
  const paid = t.prizes.length;
  if (t.remaining <= paid) return 0;
  return Math.exp(-(t.remaining - paid) / (0.08 * paid + 4));
}

/**
 * Bubble factor for a player: exact ICM once 12 or fewer are
 * left, an approximation before that.
 */
export function bubbleFactorFor(t: TournamentState, id: string, opponentIds: string[]): number {
  const e = t.entrants[id];
  if (!e || e.place !== undefined || t.remaining <= 1) return 1;
  if (t.remaining <= 12) {
    const left = standings(t);
    const stacks = left.map((x) => x.stack);
    const i = left.findIndex((x) => x.id === id);
    const prizes = t.prizes.slice(0, left.length);
    const opps = opponentIds.map((o) => left.findIndex((x) => x.id === o)).filter((j) => j >= 0 && j !== i);
    if (!opps.length) return 1;
    const bfs = opps.map((j) => bubbleFactorICM(stacks, prizes, i, j));
    return bfs.reduce((a, b) => a + b, 0) / bfs.length;
  }
  return bubbleFactorApprox(t.remaining, t.prizes.length, e.stack, averageStack(t));
}
