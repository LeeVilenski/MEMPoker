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
