/**
 * Per-combo hand strength on a given board.
 *
 * strength: 0–1, the combo's made-hand percentile among all live combos,
 *           boosted for draws on the flop and turn.
 * bucket:   a human-readable class used in explanations.
 */
import { categoryOf, score } from "@/engine/fastEval";
import { COMBO_A, COMBO_B, COMBO_INDEX, NUM_COMBOS, PREFLOP_STRENGTH } from "./combos";
import { evaluate } from "@/engine/evaluator";
import { intToCard } from "@/engine/fastEval";


export enum Bucket {
  Nothing = 0,
  Draw = 1,
  WeakPair = 2,
  TopPair = 3,
  Monster = 4,
}

export const BUCKET_LABELS: Record<Bucket, string> = {
  [Bucket.Monster]: "two pair or better",
  [Bucket.TopPair]: "top pair / overpair",
  [Bucket.WeakPair]: "weaker pairs",
  [Bucket.Draw]: "draws",
  [Bucket.Nothing]: "nothing / air",
};

export const PREFLOP_BUCKET_LABELS: Record<Bucket, string> = {
  [Bucket.Monster]: "premium (top 5%)",
  [Bucket.TopPair]: "strong (top 5–20%)",
  [Bucket.WeakPair]: "playable (top 20–50%)",
  [Bucket.Draw]: "speculative (top 50–70%)",
  [Bucket.Nothing]: "weak (bottom 30%)",
};

export interface StrengthTable {
  strength: Float32Array;
  bucket: Uint8Array;
  /** Raw made-hand score (postflop only). */
  made: Float64Array;
}

const cache = new Map<string, StrengthTable>();

function preflopTable(): StrengthTable {
  const bucket = new Uint8Array(NUM_COMBOS);
  for (let i = 0; i < NUM_COMBOS; i++) {
    const s = PREFLOP_STRENGTH[i];
    bucket[i] = s >= 0.95 ? Bucket.Monster : s >= 0.8 ? Bucket.TopPair : s >= 0.5 ? Bucket.WeakPair : s >= 0.3 ? Bucket.Draw : Bucket.Nothing;
  }
  return { strength: PREFLOP_STRENGTH, bucket, made: new Float64Array(NUM_COMBOS) };
}

/** Number of distinct ranks that would complete a straight not already made. */
export function straightOuts(rankMask: number): number {
  const has = (m: number) => {
    for (let h = 12; h >= 4; h--) if ((m & (0b11111 << (h - 4))) === 0b11111 << (h - 4)) return true;
    return (m & 0b1000000001111) === 0b1000000001111;
  };
  if (has(rankMask)) return 0;
  let outs = 0;
  for (let r = 0; r < 13; r++) if (!(rankMask & (1 << r)) && has(rankMask | (1 << r))) outs++;
  return outs;
}

function boardCategory(board: number[]): number {
  const counts = new Array(13).fill(0);
  for (const c of board) counts[c % 13]++;
  const max = Math.max(...counts);
  const pairs = counts.filter((x) => x === 2).length;
  if (max >= 4) return 7;
  if (max === 3) return pairs ? 6 : 3;
  if (pairs >= 2) return 2;
  if (pairs === 1) return 1;
  return 0;
}

/** The rank of the pair your hole cards make (pocket pair or pairing an unpaired board card), or -1. */
function ownPairRank(a: number, b: number, board: number[]): number {
  const counts = new Array(13).fill(0);
  for (const c of board) counts[c % 13]++;
  const ra = a % 13;
  const rb = b % 13;
  let best = -1;
  if (ra === rb && counts[ra] === 0) best = ra;
  for (const r of [ra, rb]) if (counts[r] === 1) best = Math.max(best, r);
  return best;
}

const RANK_PLURAL = ["Twos", "Threes", "Fours", "Fives", "Sixes", "Sevens", "Eights", "Nines", "Tens", "Jacks", "Queens", "Kings", "Aces"];
const RANK_NAME = ["Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Jack", "Queen", "King", "Ace"];

export function strengthTable(board: number[]): StrengthTable {
  if (board.length === 0) return cache.get("") ?? (cache.set("", preflopTable()), cache.get("")!);
  const key = board.join(",");
  const hit = cache.get(key);
  if (hit) return hit;

  const boardSet = new Set(board);
  const made = new Float64Array(NUM_COMBOS).fill(-1);
  const hand = new Int32Array(board.length + 2);
  for (let k = 0; k < board.length; k++) hand[k + 2] = board[k];

  const live: number[] = [];
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (boardSet.has(COMBO_A[i]) || boardSet.has(COMBO_B[i])) continue;
    hand[0] = COMBO_A[i];
    hand[1] = COMBO_B[i];
    made[i] = score(hand);
    live.push(i);
  }

  // Made-hand percentile with ties averaged.
  live.sort((x, y) => made[x] - made[y]);
  const pct = new Float32Array(NUM_COMBOS);
  for (let j = 0; j < live.length; ) {
    let k = j;
    while (k < live.length && made[live[k]] === made[live[j]]) k++;
    const p = (j + k - 1) / 2 / Math.max(1, live.length - 1);
    for (let m = j; m < k; m++) pct[live[m]] = p;
    j = k;
  }

  const boardCat = boardCategory(board);
  const topBoardRank = Math.max(...board.map((c) => c % 13));
  let boardRankMask = 0;
  const boardSuits = [0, 0, 0, 0];
  for (const c of board) {
    boardRankMask |= 1 << c % 13;
    boardSuits[(c / 13) | 0]++;
  }
  const boardStraightOuts = straightOuts(boardRankMask);
  const drawsMatter = board.length < 5;
  const flop = board.length === 3;

  const strength = new Float32Array(NUM_COMBOS);
  const bucket = new Uint8Array(NUM_COMBOS);
  for (const i of live) {
    const a = COMBO_A[i];
    const b = COMBO_B[i];
    const cat = categoryOf(made[i]);
    const contributes = cat > boardCat;

    // Draws
    let fd = false;
    let sd = 0;
    if (drawsMatter && cat < 4) {
      const sa = (a / 13) | 0;
      const sb = (b / 13) | 0;
      fd = boardSuits[sa] + 1 + (sa === sb ? 1 : 0) === 4 || (sa !== sb && boardSuits[sb] + 1 === 4);
      const outs = straightOuts(boardRankMask | (1 << a % 13) | (1 << b % 13));
      sd = outs > boardStraightOuts ? outs : 0;
    }
    let bonus = 0;
    if (fd) bonus += flop ? 0.3 : 0.18;
    if (sd >= 2) bonus += flop ? 0.22 : 0.13;
    else if (sd === 1) bonus += flop ? 0.09 : 0.05;
    bonus = Math.min(0.45, bonus);
    strength[i] = pct[i] + (1 - pct[i]) * bonus;

    // Bucket. On a paired board, "two pair" made from the board's pair plus
    // one pair of your own is really one pair: judge it by your own pair.
    const ownPair = boardCat === 1 && cat === 2 ? ownPairRank(a, b, board) : -1;
    if (ownPair >= 0) bucket[i] = ownPair >= topBoardRank ? Bucket.TopPair : Bucket.WeakPair;
    else if (cat >= 2 && contributes) bucket[i] = Bucket.Monster;
    else if (cat === 1 && contributes) {
      const pairRank = Math.floor(made[i] / 16 ** 4) % 16;
      bucket[i] = pairRank >= topBoardRank ? Bucket.TopPair : Bucket.WeakPair;
    } else if (fd || sd >= 2) bucket[i] = Bucket.Draw;
    else bucket[i] = Bucket.Nothing;
  }

  const table = { strength, bucket, made };
  if (cache.size > 200) cache.clear();
  cache.set(key, table);
  return table;
}

/**
 * Plain description of what a player holds, from their point of view:
 * "Pair of Kings", "no pair + flush draw", "board pair only + gutshot".
 */
export function describeHolding(hole: number[], board: number[]): string {
  if (!board.length) return "";
  const t = strengthTable(board);
  const i = COMBO_INDEX[hole[0] * 52 + hole[1]];
  const made = t.made[i];
  const cat = categoryOf(made);
  const b = t.bucket[i] as Bucket;
  let text: string;
  const own = cat === 2 && boardCategory(board) === 1 ? ownPairRank(hole[0], hole[1], board) : -1;
  if (own >= 0) {
    // Board pair + your pair: say which pair is yours.
    const counts = new Array(13).fill(0);
    for (const c of board) counts[c % 13]++;
    const boardPair = counts.findIndex((n) => n === 2);
    text = `Pair of ${RANK_PLURAL[own]}, with the board's ${RANK_PLURAL[boardPair]}`;
  } else if (b === Bucket.Monster || b === Bucket.TopPair || b === Bucket.WeakPair) {
    text = evaluate([...hole, ...board].map(intToCard)).description;
  }
  else if (cat >= 1) {
    // Only the board's pair: say so, and name your high card when it plays.
    const high = Math.max(hole[0] % 13, hole[1] % 13);
    const counts = new Array(13).fill(0);
    for (const c of board) counts[c % 13]++;
    const boardPair = counts.findIndex((n) => n === 2);
    text = cat === 1 && boardPair >= 0 && high > Math.max(...board.map((c) => c % 13))
      ? `${RANK_NAME[high]} high, with the board's ${RANK_PLURAL[boardPair]}`
      : "board pair only";
  }
  else text = "no pair";

  if (board.length < 5 && cat < 4) {
    const suits = [0, 0, 0, 0];
    let boardMask = 0;
    for (const c of board) { suits[(c / 13) | 0]++; boardMask |= 1 << c % 13; }
    const fd = hole.some((c) => suits[(c / 13) | 0] + hole.filter((h) => ((h / 13) | 0) === ((c / 13) | 0)).length === 4);
    const outs = straightOuts(boardMask | (1 << hole[0] % 13) | (1 << hole[1] % 13));
    const sd = outs > straightOuts(boardMask) ? outs : 0;
    if (fd && cat < 5) text += " + flush draw";
    if (sd >= 2) text += " + open-ended straight draw";
    else if (sd === 1) text += " + gutshot";
  }
  return text;
}
