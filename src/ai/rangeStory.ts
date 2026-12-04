/**
 * After the hand: what each player's actions said about their range, step by
 * step, with example hands. Built only from public information (the betting
 * and the board), the same reads the coach and the bots use.
 */
import { cardToInt, categoryOf } from "@/engine/fastEval";
import { applyAction, publicView, startHand } from "@/engine/game";
import type { HandState, LogEntry, PlayerAction } from "@/engine/types";
import { COMBO_CLASS, CLASS_PERCENTILE, NUM_COMBOS } from "./combos";
import type { OpponentModel } from "./likelihood";
import { readRanges, type OpponentRead } from "./reader";
import { Bucket, BUCKET_LABELS, strengthTable } from "./strength";

export interface RangeStep {
  street: string;
  /** What they did, e.g. "Bet 2100 (150% pot) on the flop". */
  action: string;
  /** Share of all starting hands still in their range. */
  width: number;
  /** The range in words, with example hands. */
  summary: string;
}

export interface RangeStory {
  name: string;
  position: string;
  /** True for your own range as the others read it. */
  isYou?: boolean;
  steps: RangeStep[];
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Weight per hand class, as a share of the whole range. */
function classShares(w: Float64Array, only?: (i: number) => boolean): Map<string, number> {
  const m = new Map<string, number>();
  let total = 0;
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (!w[i]) continue;
    total += w[i];
    if (only && !only(i)) continue;
    m.set(COMBO_CLASS[i], (m.get(COMBO_CLASS[i]) ?? 0) + w[i]);
  }
  if (total > 0) for (const [k, v] of m) m.set(k, v / total);
  return m;
}

/**
 * Before the flop: how wide, and where the range stops ("from AA down to
 * hands like K9o and 65s"). A class counts as in the range when most of its
 * combos are still weighted in.
 */
export function preflopSummary(w: Float64Array, width: number): string {
  const combos = new Map<string, { w: number; n: number }>();
  let max = 0;
  for (let i = 0; i < NUM_COMBOS; i++) {
    const c = combos.get(COMBO_CLASS[i]) ?? { w: 0, n: 0 };
    c.w += w[i];
    c.n++;
    combos.set(COMBO_CLASS[i], c);
  }
  for (const c of combos.values()) max = Math.max(max, c.w / c.n);
  if (max <= 0) return "No hands left.";
  const inRange = [...combos.entries()]
    .filter(([, c]) => c.w / c.n >= max * 0.5)
    .map(([k]) => k)
    .sort((a, b) => CLASS_PERCENTILE[b] - CLASS_PERCENTILE[a]);
  if (inRange.length <= 6) return `About ${pct(width)} of hands: ${inRange.join(", ")}.`;
  // The weakest hands still in, one of each kind (pair, suited, offsuit) where possible.
  const tail = [...inRange].reverse();
  const pick: string[] = [];
  for (const kind of [(c: string) => c.length === 2, (c: string) => c.endsWith("s"), (c: string) => c.endsWith("o")]) {
    const h = tail.find((c) => kind(c) && !pick.includes(c));
    if (h) pick.push(h);
  }
  return `About ${pct(width)} of hands: from ${inRange[0]} down to hands like ${pick.join(", ")}.`;
}

const STRONG_NAMES: Record<number, string> = {
  2: "two pair",
  3: "three of a kind",
  4: "straights",
  5: "flushes",
  6: "full houses",
  7: "four of a kind",
  8: "straight flushes",
};

const POSTFLOP_WORDS: Record<Bucket, string> = {
  [Bucket.Monster]: BUCKET_LABELS[Bucket.Monster],
  [Bucket.TopPair]: BUCKET_LABELS[Bucket.TopPair],
  [Bucket.WeakPair]: BUCKET_LABELS[Bucket.WeakPair],
  [Bucket.Draw]: BUCKET_LABELS[Bucket.Draw],
  [Bucket.Nothing]: BUCKET_LABELS[Bucket.Nothing],
};

/** After the flop: what kinds of hands, how often, with the likeliest examples of each. */
export function postflopSummary(w: Float64Array, board: number[]): string {
  const t = strengthTable(board);
  const parts: string[] = [];
  // Strong hands, named by what they are: "straights (KQ)" says more than "two pair or better".
  const strong = new Map<number, Map<string, number>>();
  let strongTotal = 0;
  for (const [k, v] of classShares(w, (i) => t.bucket[i] === Bucket.Monster)) strongTotal += v;
  if (strongTotal >= 0.08) {
    for (let cat = 8; cat >= 2; cat--) {
      const shares = classShares(w, (i) => t.bucket[i] === Bucket.Monster && categoryOf(t.made[i]) === cat);
      if ([...shares.values()].some((x) => x > 0)) strong.set(cat, shares);
    }
    const named = [...strong.entries()]
      .map(([cat, shares]) => ({ cat, share: [...shares.values()].reduce((a, x) => a + x, 0), shares }))
      .filter((x) => x.share >= 0.03)
      .map(({ cat, share, shares }) => `${STRONG_NAMES[cat]} ${pct(share)} (${[...shares.entries()].sort((a, c) => c[1] - a[1]).slice(0, 2).map(([k]) => k).join(", ")})`);
    parts.push(`${pct(strongTotal)} strong hands: ${named.join(", ")}`);
  }
  for (const b of [Bucket.TopPair, Bucket.WeakPair, Bucket.Draw, Bucket.Nothing]) {
    const shares = classShares(w, (i) => t.bucket[i] === b);
    const share = [...shares.values()].reduce((a, x) => a + x, 0);
    if (share < 0.08) continue;
    const examples = [...shares.entries()].sort((a, c) => c[1] - a[1]).slice(0, 3).map(([k]) => k);
    parts.push(`${pct(share)} ${POSTFLOP_WORDS[b]} (${examples.join(", ")})`);
  }
  return parts.length ? `${parts.join("; ")}.` : "No hands left.";
}

function summarise(r: OpponentRead, board: number[]): RangeStep {
  const last = r.steps.at(-1)!;
  return {
    street: last.street,
    action: last.text,
    width: last.width,
    summary: board.length ? postflopSummary(r.weights, board) : preflopSummary(r.weights, last.width),
  };
}

function actionOf(e: Extract<LogEntry, { kind: "action" }>): PlayerAction {
  if (e.action === "bet" || e.action === "raise") return { type: e.action, to: e.to };
  return { type: e.action } as PlayerAction;
}

/**
 * Replays the hand and, after every action other than a fold, notes the
 * acting player's range. Your own range is the one the others read from your
 * betting (they never see your cards).
 */
export function rangeStories(hand: HandState, heroId: string, models: Record<string, OpponentModel> = {}): RangeStory[] {
  let s = startHand(hand.config, { deck: hand.initialDeck });
  const stories = new Map<string, RangeStory>();
  for (const e of hand.log) {
    if (e.kind !== "action" || s.isComplete) continue;
    // The board as it was when they acted (a call can end the street and deal more).
    const board = s.board.map(cardToInt);
    s = applyAction(s, actionOf(e));
    if (e.action === "fold") continue;
    const isYou = e.playerId === heroId;
    // Your range as an opponent reads it; theirs as you read them.
    const other = s.players.find((p) => p.id !== heroId && p.id !== e.playerId);
    const view = publicView(s, heroId);
    const reads = isYou ? (other ? readRanges({ ...view, viewerId: other.id }, {}) : []) : readRanges(view, models);
    const r = reads.find((x) => x.playerId === e.playerId);
    if (!r || !r.steps.length) continue;
    const p = s.players.find((x) => x.id === e.playerId)!;
    const story = stories.get(e.playerId) ?? { name: isYou ? "You" : p.name, position: p.position, isYou, steps: [] };
    story.steps.push(summarise(r, board));
    stories.set(e.playerId, story);
  }
  // Opponents first (in the order they acted), then you.
  return [...stories.values()].sort((a, b) => Number(!!a.isYou) - Number(!!b.isYou));
}
