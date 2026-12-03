/**
 * Action likelihood model: P(action | hand) for every combo.
 *
 * The bot uses this two ways:
 *  1. Reading you: multiply your range by P(what you did | each hand).
 *  2. Predicting you: P(you continue | each hand) when it considers a bet,
 *     which gives its fold equity and the range it gets called by.
 *
 * Inputs are percentiles: `abs` (strength among all hands) preflop, and `rel`
 * (strength within the player's current range) for decisions that depend on
 * what that player could already have.
 */

export interface OpponentModel {
  /** Multiplies preflop opening/defending widths. 1 = standard. */
  looseness: number;
  /** Multiplies bluff frequencies. 1 = balanced. */
  bluffiness: number;
  /** Multiplies how often they continue facing bets. 1 = minimum-defence. */
  stickiness: number;
}

/**
 * What the bot assumes before it knows anything about you: standard ranges,
 * but bluffing a little less than a perfectly balanced player, as most
 * players do. Phase 4 updates this from what you actually show down.
 */
export const STANDARD_MODEL: OpponentModel = { looseness: 1, bluffiness: 0.75, stickiness: 1 };

const sig = (x: number) => 1 / (1 + Math.exp(-x));
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** Standard opening width (share of all hands) by players left to act behind. */
export function openWidth(playersBehind: number, headsUp: boolean): number {
  if (headsUp) return 0.8;
  const table = [0.45, 0.45, 0.45, 0.29, 0.22, 0.18, 0.15, 0.13, 0.11];
  return table[clamp(playersBehind, 0, 8)];
}

/**
 * Approximate push/fold (open all-in) width for a stack of `bbs` big blinds,
 * close to Nash ranges: about 50% from the small blind at 10 BB, 12% from
 * early position at a full table, wider as stacks get shorter.
 */
export function pushWidth(bbs: number, playersBehind: number, headsUp: boolean): number {
  const base = headsUp ? 0.55 : [0.45, 0.45, 0.4, 0.29, 0.22, 0.18, 0.15, 0.13, 0.11][clamp(playersBehind, 0, 8)];
  return clamp(base * (12 / Math.max(1, bbs)) ** 0.6, 0.05, 0.95);
}

/** Stack depth (in big blinds) at or below which unopened pots are push/fold. */
export const PUSH_FOLD_BB = 12;

// ---------------------------------------------------------------------------
// Preflop
// ---------------------------------------------------------------------------

export function pOpenRaise(abs: number, width: number, m: OpponentModel): number {
  const w = clamp(width * m.looseness, 0.03, 0.95);
  return Math.max(0.01, sig((abs - (1 - w)) / 0.025));
}

export function pLimp(abs: number, width: number, m: OpponentModel): number {
  const w = clamp(width * m.looseness, 0.03, 0.95);
  // Limps come from the hands just outside a raising range, rarely monsters.
  const playable = sig((abs - (1 - Math.min(0.95, w * 1.6))) / 0.04);
  return Math.max(0.02, playable * (1 - 0.8 * sig((abs - (1 - w * 0.4)) / 0.03)));
}

/** Big blind checking its option: everything but most strong hands. */
export function pCheckOption(abs: number): number {
  return Math.max(0.1, 1 - 0.8 * sig((abs - 0.85) / 0.03));
}

/**
 * Share of a range that continues preflop facing a raise.
 * raisesFaced: 1 = facing an open, 2 = facing a 3-bet, 3+ = 4-bet or more.
 */
export function preflopDefend(raisesFaced: number, isBigBlind: boolean, headsUp: boolean, m: OpponentModel): number {
  let d: number;
  if (raisesFaced <= 1) d = isBigBlind ? (headsUp ? 0.65 : 0.4) : 0.15;
  else if (raisesFaced === 2) d = 0.45;
  else d = 0.35;
  return clamp(d * m.looseness * m.stickiness, 0.05, 0.9);
}

export function pPreflopCall(rel: number, defend: number): number {
  const cont = sig((rel - (1 - defend)) / 0.04);
  const raises = sig((rel - (1 - defend * 0.3)) / 0.03);
  return Math.max(0.02, cont * (1 - 0.75 * raises));
}

export function pPreflopRaise(rel: number, defend: number, m: OpponentModel): number {
  const value = sig((rel - (1 - defend * 0.3)) / 0.03);
  // Bluff re-raises come from hands just below the calling range.
  const lo = 1 - defend - 0.15;
  const band = sig((rel - lo) / 0.03) * (1 - sig((rel - (1 - defend)) / 0.03));
  return Math.max(0.01, value, 0.25 * m.bluffiness * band);
}

// ---------------------------------------------------------------------------
// Postflop
// ---------------------------------------------------------------------------

/**
 * Betting `f` × pot. Value from the top of the range, bluffs from the bottom
 * in roughly the ratio that makes a caller indifferent (f / (1 + 2f)),
 * semi-bluffs from draws.
 */
export function pBet(rel: number, f: number, isDraw: boolean, m: OpponentModel): number {
  const valueShare = clamp(0.32 - 0.04 * Math.min(f, 2), 0.2, 0.32);
  const value = sig((rel - (1 - valueShare)) / 0.05);
  const bluffShare = clamp(valueShare * (f / (1 + f)) * m.bluffiness, 0, 0.4);
  const bluff = sig((bluffShare - rel) / 0.04);
  const semi = isDraw ? 0.45 * m.bluffiness : 0;
  return clamp(Math.max(value, bluff, semi), 0.04, 1);
}

export function pCheck(rel: number): number {
  return Math.max(0.08, 1 - 0.75 * sig((rel - 0.72) / 0.05));
}

/** Facing a bet of `f` × pot (pot before the bet). */
export function postflopDefend(f: number, m: OpponentModel): number {
  return clamp((1 / (1 + f)) * m.stickiness, 0.15, 0.92);
}

export function pCall(rel: number, f: number, m: OpponentModel): number {
  const d = postflopDefend(f, m);
  const cont = sig((rel - (1 - d)) / 0.05);
  return Math.max(0.03, cont * (1 - 0.6 * sig((rel - 0.93) / 0.03)));
}

export function pRaise(rel: number, isDraw: boolean, m: OpponentModel): number {
  const value = sig((rel - 0.88) / 0.04);
  const bluff = 0.5 * m.bluffiness * sig((0.06 - rel) / 0.03);
  const semi = isDraw ? 0.3 * m.bluffiness : 0;
  return clamp(Math.max(value, bluff, semi), 0.02, 1);
}

/** Probability the hand continues (calls or raises) facing a bet of f × pot. */
export function pContinuePostflop(rel: number, f: number, isDraw: boolean, m: OpponentModel): number {
  const call = pCall(rel, f, m);
  const raise = Math.min(1 - call, pRaise(rel, isDraw, m) * 0.5);
  return clamp(call + raise, 0, 1);
}

export function pContinuePreflop(rel: number, defend: number, m: OpponentModel): number {
  return clamp(pPreflopCall(rel, defend) + pPreflopRaise(rel, defend, m), 0, 1);
}
