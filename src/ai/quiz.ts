/**
 * Practice from your own hands: past decisions after the flop turned into
 * questions. First "how often does your hand beat what they likely have?",
 * then "what's the best play?", then the coach's answer with the hand ladder.
 *
 * Only uses what you could see at the time, like the coach.
 */
import type { HandReview } from "./coach";
import type { LadderRung } from "./handVsRange";

export type StrengthAnswer = "most" | "half" | "few";

export const STRENGTH_CHOICES: { value: StrengthAnswer; label: string }[] = [
  { value: "most", label: "Most of them (7 or more in 10)" },
  { value: "half", label: "About half (4 to 6 in 10)" },
  { value: "few", label: "Few of them (3 or fewer in 10)" },
];

export interface QuizItem {
  id: string;
  handNumber: number;
  street: string;
  yourCards: string;
  board: string[];
  /** The opponent the question is about. */
  opponent: string;
  /** What they did, without the example hands (those would give the answer away). */
  story: string;
  price?: string;
  /** Share of their likely hands you beat right now (ties count half). */
  beatShare: number;
  strengthAnswer: StrengthAnswer;
  /** The plays you could make ("Fold", "Call", "Raise"…) and which are right. */
  plays: string[];
  rightPlays: string[];
  /** What you actually did. */
  youDid: string;
  /** Revealed after answering. */
  reveal: { strength?: string; why?: string; ladder?: { name: string; rungs: LadderRung[] } };
}

/** Plays within this many big blinds of the best one also count as right. */
const CLOSE_BB = 0.3;

function bucket(share: number): StrengthAnswer | undefined {
  // Skip shares right on a boundary: those questions are coin flips, not lessons.
  if (Math.abs(share - 0.65) < 0.04 || Math.abs(share - 0.35) < 0.04) return undefined;
  return share > 0.65 ? "most" : share < 0.35 ? "few" : "half";
}

const playType = (label: string) => (label.startsWith("All-in") ? "All-in" : label.split(" ")[0]);

/** Quiz questions from your reviewed hands, newest first. */
export function buildQuiz(reviews: Record<number, HandReview>, bigBlind: number, limit = 20): QuizItem[] {
  const items: QuizItem[] = [];
  const hands = Object.entries(reviews).sort((a, b) => Number(b[0]) - Number(a[0]));
  for (const [n, r] of hands) {
    for (const d of r.decisions) {
      const t = d.thought;
      const key = d.strength?.opponents.find((o) => o.name === d.strength!.key) ?? d.strength?.opponents[0];
      const vs = key?.vs;
      if (!vs || !t.context || !d.coaching || t.options.length < 2) continue;
      const beatShare = vs.youBeat.share + vs.ties.share / 2;
      const strengthAnswer = bucket(beatShare);
      if (!strengthAnswer) continue;
      const bestEv = Math.max(...t.options.map((o) => o.ev));
      const byType = new Map<string, number>();
      for (const o of t.options) byType.set(playType(o.label), Math.max(byType.get(playType(o.label)) ?? -Infinity, o.ev));
      const plays = [...byType.keys()];
      const rightPlays = plays.filter((p) => bestEv - byType.get(p)! <= CLOSE_BB * bigBlind);
      // Everything right means there's nothing to learn from the choice.
      if (rightPlays.length === plays.length) continue;
      const story = d.coaching.table
        .split(/(?<=\.)\s+/)
        .filter((x) => !/^Hands that play like this/.test(x))
        .join(" ");
      items.push({
        id: `${n}-${d.logIndex}`,
        handNumber: Number(n),
        street: d.street,
        yourCards: t.myCards,
        board: t.context.board,
        opponent: key!.name,
        story,
        price: d.coaching.price && t.context.callAmount > 0 ? d.coaching.price : undefined,
        beatShare,
        strengthAnswer,
        plays,
        rightPlays,
        youDid: d.took,
        reveal: { strength: d.coaching.strength, why: d.coaching.why, ladder: d.coaching.ladder },
      });
      if (items.length >= limit) return items;
    }
  }
  return items;
}
