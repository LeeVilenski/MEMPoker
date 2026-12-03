/**
 * Tournament maths: blind structures, payouts, ICM, bubble pressure,
 * M-ratio and push/fold widths.
 */

export interface Level {
  level: number;
  sb: number;
  bb: number;
  ante: number;
}

export type Speed = "turbo" | "standard" | "deep";

export const SPEEDS: Record<Speed, { label: string; handsPerLevel: number; description: string }> = {
  turbo: { label: "Turbo", handsPerLevel: 6, description: "Blinds up every 6 hands: quick, push/fold arrives fast" },
  standard: { label: "Standard", handsPerLevel: 10, description: "Blinds up every 10 hands" },
  deep: { label: "Deep (WSOP-style)", handsPerLevel: 20, description: "Blinds up every 20 hands: lots of play" },
};

/**
 * Blind levels, WSOP style: 100/200 with a 200 big-blind ante, small blind
 * always half the big blind, rising through standard chip values.
 */
export function blindLevels(count = 60): Level[] {
  const ladder = [200, 300, 400, 500, 600, 800, 1000, 1200, 1600, 2000, 2400, 3000, 4000, 5000, 6000, 8000, 10000, 12000, 16000, 20000, 24000, 30000, 40000, 50000, 60000, 80000, 100000, 120000, 160000, 200000, 240000, 300000, 400000, 500000, 600000, 800000, 1000000];
  const out: Level[] = [];
  for (let i = 0; i < count; i++) {
    const bb = ladder[Math.min(i, ladder.length - 1)] * (i >= ladder.length ? 2 ** (i - ladder.length + 1) : 1);
    out.push({ level: i + 1, sb: bb / 2, bb, ante: bb });
  }
  return out;
}

/** Number of paid places: ~15% of the field, sit-and-go style for small fields. */
export function paidPlaces(field: number): number {
  if (field <= 3) return 1;
  if (field <= 6) return 2;
  if (field <= 10) return 3;
  if (field <= 20) return 4;
  return Math.max(5, Math.round(field * 0.15));
}

/**
 * Prize for each paid place (index 0 = winner). Steep at the top like real
 * events, with the min-cash around 1.5–2× the buy-in for big fields.
 */
export function payouts(field: number, buyIn: number, paidOverride?: number): number[] {
  const pool = field * buyIn;
  const paid = paidOverride ? Math.max(1, Math.min(field, paidOverride)) : paidPlaces(field);
  if (paidOverride && paid > 3 && (field > 20 || paid !== paidPlaces(field))) return powerLawPayouts(field, buyIn, paid);
  if (paid === 1) return [pool];
  if (field <= 10) {
    const table: Record<number, number[]> = { 2: [0.65, 0.35], 3: [0.5, 0.3, 0.2] };
    return table[paid].map((f) => Math.round(pool * f));
  }
  if (field <= 20) return [0.4, 0.3, 0.18, 0.12].map((f) => Math.round(pool * f));
  return powerLawPayouts(field, buyIn, paid);
}

function powerLawPayouts(field: number, buyIn: number, paid: number): number[] {
  const pool = field * buyIn;
  const minCash = buyIn * (field >= 500 ? 1.5 : field >= 100 ? 1.75 : 2);
  // Power-law above the min-cash, solved so everything sums to the pool.
  const spare = pool - minCash * paid;
  const alpha = 1.05;
  // Weights fall to zero at the last paid place, so the min-cash is exactly minCash.
  const last = 1 / paid ** alpha;
  const w = Array.from({ length: paid }, (_, i) => 1 / (i + 1) ** alpha - last);
  const wsum = w.reduce((a, b) => a + b, 0);
  const out = w.map((x) => Math.round(minCash + (spare * x) / wsum));
  out[0] += pool - out.reduce((a, b) => a + b, 0); // rounding
  return out;
}

// ---------------------------------------------------------------------------
// ICM
// ---------------------------------------------------------------------------

/**
 * Malmuth–Harville ICM: each player's expected prize from their chip stack.
 * Exact for up to ~14 players (memoised over subsets).
 */
export function icm(stacks: number[], prizes: number[]): number[] {
  const n = stacks.length;
  if (n > 14) throw new Error("icm: too many players for exact ICM");
  const prize = (place: number) => prizes[place] ?? 0;
  const total = stacks.reduce((a, b) => a + b, 0);
  const eq = new Array(n).fill(0);
  if (total <= 0) return eq;
  const memo = new Map<number, number[]>();

  // Expected prize for each player given the set of players still unplaced (mask).
  const solve = (mask: number, place: number): number[] => {
    const hit = memo.get(mask);
    if (hit) return hit;
    const res = new Array(n).fill(0);
    if (place >= prizes.length) {
      memo.set(mask, res);
      return res;
    }
    let chips = 0;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) chips += stacks[i];
    if (chips <= 0) {
      memo.set(mask, res);
      return res;
    }
    for (let i = 0; i < n; i++) {
      if (!(mask & (1 << i))) continue;
      const p = stacks[i] / chips;
      if (p === 0) continue;
      res[i] += p * prize(place);
      const sub = solve(mask & ~(1 << i), place + 1);
      for (let j = 0; j < n; j++) res[j] += p * sub[j];
    }
    memo.set(mask, res);
    return res;
  };
  // Zero-chip players finish last, in no particular order.
  const alive = stacks.map((s, i) => (s > 0 ? 1 << i : 0)).reduce((a, b) => a | b, 0);
  return solve(alive, 0);
}

/**
 * Bubble factor for player i against player j: how much more a loss hurts
 * than a win helps, in prize-money terms. 1 = chips are money (cash game).
 */
export function bubbleFactorICM(stacks: number[], prizes: number[], i: number, j: number): number {
  const s = Math.min(stacks[i], stacks[j]);
  if (s <= 0) return 1;
  const base = icm(stacks, prizes)[i];
  const win = stacks.slice();
  win[i] += s;
  win[j] -= s;
  const lose = stacks.slice();
  lose[i] -= s;
  lose[j] += s;
  const gain = icm(win, prizes)[i] - base;
  const loss = base - icm(lose, prizes)[i];
  if (gain <= 0) return 3;
  return Math.max(1, Math.min(3, loss / gain));
}

/**
 * Approximate bubble factor for big fields, from how close the money is and
 * how short the player is relative to the average.
 */
export function bubbleFactorApprox(remaining: number, paid: number, stack: number, avgStack: number): number {
  if (remaining <= 1) return 1;
  const short = Math.min(1.5, Math.max(0.5, avgStack / Math.max(1, stack))); // short stacks feel it more
  if (remaining > paid) {
    const away = remaining - paid;
    const near = Math.exp(-away / (0.08 * paid + 4));
    return 1.05 + 1.2 * near * short;
  }
  // In the money: pay jumps keep some pressure on.
  return 1.1 + 0.1 * short;
}

// ---------------------------------------------------------------------------
// Stack health
// ---------------------------------------------------------------------------

/** Harrington's M: how many orbits you can survive without playing a hand. */
export function mRatio(stack: number, level: Level): number {
  // With a big-blind ante, one ante is paid per orbit.
  return stack / (level.sb + level.bb + level.ante);
}

export type Zone = "green" | "yellow" | "orange" | "red" | "dead";

export function zoneFor(m: number): { zone: Zone; advice: string } {
  if (m >= 20) return { zone: "green", advice: "Healthy stack: play your normal game." };
  if (m >= 10) return { zone: "yellow", advice: "Getting shorter: tighten up speculative hands and favour raising over calling." };
  if (m >= 6) return { zone: "orange", advice: "Short: look for spots to re-shove; small-pair and suited-connector speculation is gone." };
  if (m >= 1) return { zone: "red", advice: "Push or fold: open all-in or fold; don't min-raise and fold." };
  return { zone: "dead", advice: "Desperate: shove any reasonable hand at the first chance." };
}
