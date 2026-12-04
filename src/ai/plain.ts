/**
 * Plain-English helpers: turn percentages, ranges and seat names into words
 * a newer player can follow without knowing poker jargon.
 */

/** "about 1 time in 4", "about half the time", "most of the time"… */
export function chance(p: number): string {
  if (p >= 0.93) return "almost every time";
  if (p >= 0.82) return "most of the time";
  if (p >= 0.68) return "about 3 times in 4";
  if (p >= 0.58) return "about 2 times in 3";
  if (p >= 0.45) return "about half the time";
  if (p >= 0.02) return `about 1 time in ${Math.max(2, Math.round(1 / p))}`;
  return "almost never";
}

const PLAIN_BUCKETS: Record<string, string> = {
  "two pair or better": "a very strong hand (two pair or better)",
  "top pair / overpair": "a good pair",
  "weaker pairs": "a small pair",
  draws: "a draw (hoping to make a straight or flush)",
  "nothing / air": "nothing much",
  "premium (top 5%)": "a monster like AA, KK, QQ or AK",
  "strong (top 5–20%)": "a strong hand",
  "playable (top 20–50%)": "an OK hand",
  "speculative (top 50–70%)": "a weak-ish hand",
  "weak (bottom 30%)": "junk",
};

/** "mostly a good pair, sometimes nothing much" from a range breakdown. */
export function likelyHands(breakdown: { label: string; share: number }[]): string {
  const top = [...breakdown].filter((b) => b.share >= 0.15).sort((a, b) => b.share - a.share);
  if (!top.length) return "anything";
  const words = top.map((b) => PLAIN_BUCKETS[b.label] ?? b.label);
  if (top[0].share >= 0.6) return `${words[0]} almost every time`;
  if (words.length === 1) return `${words[0]} most of the time`;
  return `${words[0]} most of the time, sometimes ${words[1]}`;
}

/** "no pair + flush draw + gutshot" → "no pair, plus a flush draw and an inside straight draw". */
export function plainHolding(text: string): string {
  const parts = text.split(" + ");
  const map = (x: string) =>
    x === "flush draw" ? "a flush draw" : x === "open-ended straight draw" ? "a straight draw" : x === "gutshot" ? "an inside straight draw" : x;
  const base = parts[0].toLowerCase();
  const extras = parts.slice(1).map(map);
  if (!extras.length) return base;
  return `${base}, plus ${extras.join(" and ")}`;
}

/** "You'd win X; you needed Y" with a sensible verdict even when both round to the same words. */
export function comparedTo(win: number, need: number): string {
  const w = chance(win);
  const n = chance(need);
  if (w === n) return win >= need ? "just enough" : "just short of that";
  return win >= need ? "more than enough" : "not enough";
}

/** Friendly seat names. */
export function seatName(position: string): string {
  switch (position) {
    case "BTN":
      return "Dealer";
    case "SB":
      return "Small blind";
    case "BB":
      return "Big blind";
    case "CO":
      return "Late";
    case "HJ":
    case "LJ":
      return "Middle";
    default:
      return position.startsWith("UTG") ? "Early" : position;
  }
}

/** What a seat means for how to play. `who` = whose seat ("you" or "me"). */
export function seatAdvice(position: string, who: "you" | "me" = "you"): string {
  const subj = who === "you" ? "you act" : "I act";
  switch (position) {
    case "BTN":
      return `the dealer seat, where ${subj} last after the flop (the best seat)`;
    case "CO":
      return "a late seat, with only a couple of players left to act";
    case "SB":
    case "BB":
      return `the blinds, where ${subj} first after the flop (the hardest seats)`;
    case "HJ":
    case "LJ":
      return "a middle seat";
    default:
      return position.startsWith("UTG") ? `an early seat, with most of the table still to act after ${who === "you" ? "you" : "me"}` : "this seat";
  }
}

/** Hand classes in words: "AKs" → "Ace-King suited". */
export function handName(cls: string): string {
  const R: Record<string, string> = { A: "Ace", K: "King", Q: "Queen", J: "Jack", T: "Ten", "9": "Nine", "8": "Eight", "7": "Seven", "6": "Six", "5": "Five", "4": "Four", "3": "Three", "2": "Two" };
  if (cls.length === 2) return `a pair of ${R[cls[0]]}s`.replace("Sixs", "Sixes");
  return `${R[cls[0]]}-${R[cls[1]]}${cls[2] === "s" ? " suited" : cls[2] === "o" ? " offsuit" : ""}`;
}

// ---------------------------------------------------------------------------
// Bet sizes, prices and outs in plain words
// ---------------------------------------------------------------------------

const n0 = (x: number) => Math.round(x).toLocaleString("en-GB");

const POT_WORDS: [number, string, string][] = [
  [0.25, "a quarter of the pot", "¼ pot"],
  [1 / 3, "a third of the pot", "⅓ pot"],
  [0.5, "half the pot", "½ pot"],
  [2 / 3, "two-thirds of the pot", "⅔ pot"],
  [0.75, "three-quarters of the pot", "¾ pot"],
  [1, "the size of the pot", "pot"],
  [1.25, "1¼ times the pot", "1¼× pot"],
  [1.5, "1½ times the pot", "1½× pot"],
  [2, "twice the pot", "2× pot"],
  [3, "three times the pot", "3× pot"],
];

/**
 * A bet's size next to the pot it was made into: "half the pot",
 * "1½ times the pot", or "a bit more than half the pot" between the usual sizes.
 * `short`: compact form for buttons and logs ("½ pot", "58% pot").
 */
export function potShare(bet: number, pot: number, short = false): string {
  if (pot <= 0) return short ? "all-in" : "everything";
  const r = bet / pot;
  const [v, long, brief] = POT_WORDS.reduce((a, b) => (Math.abs(b[0] - r) < Math.abs(a[0] - r) ? b : a));
  if (Math.abs(v - r) / v < 0.12) return short ? brief : long;
  if (short) return `${Math.round(r * 100)}% pot`;
  // In words only, so plain coaching never needs a percentage.
  if (r < 0.25) return "less than a quarter of the pot";
  if (r > 3) return "more than three times the pot";
  return `a bit ${r > v ? "more" : "less"} than ${long}`;
}

/**
 * A bet or raise next to the pot, measured the way the bet buttons do:
 * call first, then the raise on top of that against the pot after your call.
 * So the "Pot" button is exactly "the size of the pot". For a bet (nothing to
 * call) it's simply the bet against the pot.
 */
export function raiseShare(to: number, committed: number, call: number, pot: number, short = false): string {
  return potShare(to - committed - call, pot + call, short);
}

/**
 * A probability as a small fraction: 0.25 → "1 in 4", 0.3 → "3 in 10",
 * 0.43 → "3 in 7". Picks the simplest fraction (denominator up to 10)
 * that's close, so the numbers stay easy to picture.
 */
export function fractionText(p: number): string {
  if (p <= 0) return "never";
  if (p >= 1) return "every time";
  let best = { n: 1, d: 2, err: Infinity };
  for (let d = 2; d <= 10; d++) {
    const n = Math.max(1, Math.min(d - 1, Math.round(p * d)));
    const err = Math.abs(n / d - p);
    // Prefer the smaller denominator unless the bigger one is clearly closer.
    if (err < best.err - 0.012) best = { n, d, err };
  }
  if (best.err > 0.03 && p < 0.1) return `1 in ${Math.round(1 / p)}`;
  return `${best.n} in ${best.d}`;
}

/** Share of the time you must win for a call to break even: call / (pot already in the middle + call). */
export function callNeeds(call: number, pot: number): number {
  return call / (pot + call);
}

/** How often a bet must make everyone fold to break even as a pure bluff: bet / (pot + bet). */
export function bluffNeeds(bet: number, pot: number): number {
  return bet / (pot + bet);
}

/** "1 time in 4", "3 times in 10". */
export function timesIn(p: number): string {
  const f = fractionText(p);
  const m = f.match(/^(\d+) in (\d+)$/);
  if (!m) return f;
  return `${m[1]} ${m[1] === "1" ? "time" : "times"} in ${m[2]}`;
}

/**
 * Facing a bet: the price in one sentence. `pot` is everything in the middle
 * before you call, their bet included; `theirBet` adds the bet as a share of
 * the pot it went into.
 * "They bet half the pot. You call 200 to win 600, so you need to win 1 time in 4."
 */
export function priceSentence(call: number, pot: number, theirBet?: number): string {
  const lead = theirBet !== undefined && pot - theirBet > 0 ? `They bet ${potShare(theirBet, pot - theirBet)}. ` : "";
  return `${lead}You call ${n0(call)} to win ${n0(pot)}, so you need to win ${timesIn(callNeeds(call, pot))}.`;
}

/** Making a bet as a bluff: "Betting 300 (three-quarters of the pot) has to make them fold 3 times in 7." */
export function bluffSentence(bet: number, pot: number): string {
  return `Betting ${n0(bet)} (${potShare(bet, pot)}) has to make them fold ${timesIn(bluffNeeds(bet, pot))}.`;
}

/** Chance of hitting one of `outs` cards: next card, and by the river when two cards are to come. */
export function outsChance(outs: number, boardSize: number, heroCards = 2): { next: number; byRiver?: number } {
  const unseen = 52 - heroCards - boardSize;
  const next = outs / unseen;
  if (boardSize !== 3) return { next };
  const miss = ((unseen - outs) * (unseen - outs - 1)) / (unseen * (unseen - 1));
  return { next, byRiver: 1 - miss };
}

/** "You have 9 outs: about 1 in 5 on the next card, 1 in 3 by the river." */
export function outsSentence(outs: number, boardSize: number): string {
  if (boardSize >= 5 || outs <= 0) return "";
  const n = Math.round(outs);
  const c = outsChance(n, boardSize);
  const river = c.byRiver !== undefined ? `, ${fractionText(c.byRiver)} by the river` : "";
  return `You have ${n} out${n === 1 ? "" : "s"}: about ${fractionText(c.next)} on the next card${river}.`;
}

/** "1st", "2nd", "3rd", "4th", "11th", "22nd". */
function ordinal(n: number): string {
  const t = n % 100;
  if (t >= 11 && t <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
}

/** "AKs" → "A-K suited", "JJ" → "J-J". */
function classWords(cls: string): string {
  const r = (x: string) => (x === "T" ? "10" : x);
  return `${r(cls[0])}-${r(cls[1])}${cls[2] === "s" ? " suited" : ""}`;
}

/**
 * Where a starting hand ranks among the 169 different ones:
 * "the 4th-best of the 169 starting hands (only A-A, K-K and Q-Q are better)".
 * `percentile` is the class's strength (CLASS_PERCENTILE); `all` every class's.
 */
export function startingRank(cls: string, all: Record<string, number>): string {
  const order = Object.entries(all).sort((a, b) => b[1] - a[1]).map(([c]) => c);
  const n = order.indexOf(cls) + 1;
  if (n <= 0) return "";
  if (n === 1) return `the best of the ${order.length} starting hands`;
  const better = order.slice(0, n - 1).map(classWords);
  const list = better.length > 1 ? `${better.slice(0, -1).join(", ")} and ${better.at(-1)}` : better[0];
  if (n <= 4) return `the ${ordinal(n)}-best of the ${order.length} starting hands (only ${list} ${n === 2 ? "is" : "are"} better)`;
  if (n <= 20) return `the ${ordinal(n)}-best of the ${order.length} starting hands`;
  const half = n <= order.length / 2 ? "top" : "bottom";
  return `about the ${ordinal(Math.round(n / 5) * 5 || n)}-best of the ${order.length} starting hands (${half} half)`;
}

/**
 * A playing range on the same scale as startingRank: how many of the 169
 * starting hands it covers, and the weakest one in it.
 * `width` is the share of dealt hands (combos) the range plays.
 */
export function rangeCutoff(width: number, all: Record<string, number>): { count: number; edge: string } {
  const order = Object.entries(all).sort((a, b) => b[1] - a[1]);
  const inside = order.filter(([, p]) => p >= 1 - width);
  const last = inside.at(-1) ?? order[0];
  return { count: Math.max(1, inside.length), edge: classWords(last[0]) };
}
