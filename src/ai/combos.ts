/**
 * The 1,326 two-card starting combos, their 169 hand classes (e.g. "AKs"),
 * and each combo's preflop strength percentile (0 = worst, 1 = best).
 */
import { RANKS } from "@/engine/cards";
import { intToCard } from "@/engine/fastEval";
import { PREFLOP_ORDER } from "./preflopTable";

export const NUM_COMBOS = 1326;

/** COMBO_A[i], COMBO_B[i]: the two card ints of combo i (A > B by int). */
export const COMBO_A = new Uint8Array(NUM_COMBOS);
export const COMBO_B = new Uint8Array(NUM_COMBOS);
/** Index lookup: COMBO_INDEX[a * 52 + b] for any order of a, b. */
export const COMBO_INDEX = new Int16Array(52 * 52).fill(-1);

{
  let i = 0;
  for (let a = 1; a < 52; a++) {
    for (let b = 0; b < a; b++) {
      COMBO_A[i] = a;
      COMBO_B[i] = b;
      COMBO_INDEX[a * 52 + b] = i;
      COMBO_INDEX[b * 52 + a] = i;
      i++;
    }
  }
}

/** Hand class label for two card ints, e.g. "AKs", "T9o", "77". */
export function classOf(a: number, b: number): string {
  const ra = a % 13;
  const rb = b % 13;
  const hi = Math.max(ra, rb);
  const lo = Math.min(ra, rb);
  if (hi === lo) return `${RANKS[hi]}${RANKS[lo]}`;
  const suited = ((a / 13) | 0) === ((b / 13) | 0);
  return `${RANKS[hi]}${RANKS[lo]}${suited ? "s" : "o"}`;
}

export const COMBO_CLASS: string[] = Array.from({ length: NUM_COMBOS }, (_, i) => classOf(COMBO_A[i], COMBO_B[i]));

export function comboLabel(i: number): string {
  return `${intToCard(COMBO_A[i])}${intToCard(COMBO_B[i])}`;
}

const classCombos = (c: string) => (c.length === 2 ? 6 : c.endsWith("s") ? 4 : 12);

/**
 * Preflop percentile per class: share of all combos ranked strictly worse,
 * plus half of its own (so the class sits in the middle of its band).
 */
export const CLASS_PERCENTILE: Record<string, number> = {};
{
  let worse = NUM_COMBOS;
  for (const c of PREFLOP_ORDER) {
    const n = classCombos(c);
    worse -= n;
    CLASS_PERCENTILE[c] = (worse + n / 2) / NUM_COMBOS;
  }
}

export const PREFLOP_STRENGTH = Float32Array.from(COMBO_CLASS, (c) => CLASS_PERCENTILE[c]);

/** True if the combo uses any of the given card ints. */
export function comboHits(i: number, dead: ArrayLike<number>): boolean {
  const a = COMBO_A[i];
  const b = COMBO_B[i];
  for (let k = 0; k < dead.length; k++) if (dead[k] === a || dead[k] === b) return true;
  return false;
}
