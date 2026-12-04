/**
 * Lessons: the one idea each decision was really about (a value bet, a
 * bluff, the price of a call…), so the coach can say "you missed 3 value
 * bets this session: here's the idea again" instead of only counting
 * mistakes.
 */
import type { DecisionReview, HandReview } from "./coach";
import { keyDecision } from "./coach";

export type Concept =
  | "starting-hands"
  | "value-bet"
  | "bluff"
  | "semi-bluff"
  | "c-bet"
  | "bet-size"
  | "pot-odds"
  | "hand-strength"
  | "pot-control"
  | "free-card"
  | "trap"
  | "multiway";

export interface Lesson {
  title: string;
  /** The idea in two or three plain sentences. */
  idea: string;
  /** A concrete example with cards and pot sizes. */
  example: string;
  /** One rule of thumb to remember at the table. */
  rule: string;
}

export const LESSONS: Record<Concept, Lesson> = {
  "starting-hands": {
    title: "Which hands to play",
    idea: "Most two-card hands lose money, so good players fold most of them. The earlier your seat, the more players still to act who might wake up with a better hand, so the tighter you play. From the dealer seat you can play many more.",
    example: "From an early seat, raise hands like 9-9, A-Q, A-J suited and K-Q suited; fold K-9 offsuit. From the dealer seat with everyone folded to you, K-9 offsuit is a fine raise.",
    rule: "Early seat: only strong hands. Late seat: open up. Raise or fold; don't just call.",
  },
  "value-bet": {
    title: "Value bets",
    idea: "A value bet is a bet you make because worse hands will call it. If you check a strong hand, the hands you beat often check too and pay you nothing. Betting is how good hands win money.",
    example: "You hold A♠J♦ on J♥8♥3♣. Hands like K♣J♣, Q♠J♠, 10-10 and flush draws like K♥Q♥ will call a ¾-pot bet, and you beat all of them.",
    rule: "When you're probably ahead, bet. Ask: which worse hands will call this?",
  },
  bluff: {
    title: "Bluffs",
    idea: "A bluff is a bet you make because better hands will fold. It doesn't need to work every time: a half-pot bluff pays for itself if it works just 1 time in 3. Bluff when your story makes sense, against one or two players, and against players who can fold.",
    example: "You raised before the flop with 6♣5♣, missed, and the river is an ace. Your raise already said 'strong hand', so the ace fits your story. A half-pot bet needs them to fold 1 time in 3, and pairs like 8-8 often will.",
    rule: "Only bluff when your betting tells a believable story and they're likely to fold often enough for the size.",
  },
  "semi-bluff": {
    title: "Semi-bluffs",
    idea: "A semi-bluff is a bet with a hand that's behind now but can improve, like a flush or straight draw. It wins two ways: they fold now, or they call and you hit your card.",
    example: "You hold K♥Q♥ on J♥8♥3♣: 9 hearts make your flush (about 1 in 5 next card, 1 in 3 by the river). Betting gives them the chance to fold first.",
    rule: "Strong draws on the flop and turn are good hands to bet with. On the river a draw that missed is just a bluff.",
  },
  "c-bet": {
    title: "Continuation bets",
    idea: "When you raise before the flop, everyone expects strong hands like A-K, A-Q and big pairs. Betting again on the flop (a continuation bet, or c-bet) keeps telling that story, and a small bet only has to work 1 time in 4.",
    example: "You raised with A♦Q♣, one player called, and the flop is K♠7♦2♣. That flop fits the A-K and K-K you could have far better than their 9-8 or 6-6, so a ⅓-pot bet wins the pot often, even though you missed.",
    rule: "C-bet small on high, dry flops (A-, K-high). Check more on low, connected flops like 8♥7♥6♣ that hit the callers.",
  },
  "bet-size": {
    title: "Bet sizing",
    idea: "The size of a bet decides what it achieves. With a strong hand, bet as much as the hands you beat will still call. With a bluff, use the smallest bet that still gets enough folds.",
    example: "Into a 400 pot, a 300 bet (¾ pot) needs a bluff to work 3 times in 7, but makes a caller with a worse hand pay 300 instead of about 130 (⅓ pot).",
    rule: "Value: as big as they'll call. Bluff: as small as still works. Think in fractions of the pot: ⅓, ½, ¾, pot.",
  },
  "pot-odds": {
    title: "The price of a call",
    idea: "When someone bets, compare what you pay with what you can win. If they bet half the pot you call 1 part to win 3, so you need to win 1 time in 4. If your hand wins more often than that, calling makes money in the long run.",
    example: "Pot 400, they bet 200. You call 200 to win 600: you need 1 time in 4. A flush draw on the flop wins about 1 time in 3 by the river, so it's a call.",
    rule: "Half-pot bet: need 1 in 4. ¾-pot: 3 in 10. Pot-sized: 1 in 3.",
  },
  "hand-strength": {
    title: "Strong isn't the same as best",
    idea: "A hand is only as good as the hands it's up against. Two pair is strong in general, but when someone raises big on a board with four hearts, the hands they raise with often beat it. Think about which of their likely hands beat you.",
    example: "You hold 9♣8♣ on 9♥8♥2♥ K♥ and they bet the pot. Any single heart beats your two pair, and players bet like this with flushes.",
    rule: "Before you call a big bet, name three hands they'd play this way and count how many you beat.",
  },
  "pot-control": {
    title: "Medium hands: keep the pot small",
    idea: "With a medium hand (second pair, a weak top pair) betting often backfires: worse hands fold and only better ones call. Checking keeps the pot small and still wins against their bluffs at the end.",
    example: "You hold 10♣9♣ on J♦9♥4♠. If you bet, hands like J-x call and 6-5 folds. Check and let them bluff.",
    rule: "Bet when worse hands call or better hands fold. If neither happens, check.",
  },
  "free-card": {
    title: "Behind but not beaten: take a free card",
    idea: "When you're probably behind, a bet mostly gets called by the hands that beat you, and with two or more players a bluff has to get past all of them. But a hand with a few good cards left can still win. If nobody bets, checking lets you see the next card for free.",
    example: "You hold A♥K♥ on J♠9♠7♥ against two players. Any Jack or 9 beats you, and one of them often has one. Check: any Ace or King on the turn (6 cards) probably puts you ahead, and it cost you nothing to see it.",
    rule: "Behind with something to hope for? Check and take the free card. If they bet, compare the price to how often you'll catch up.",
  },
  trap: {
    title: "Traps and check-raises",
    idea: "With a very strong hand against a player who bets a lot, checking can win more: a check looks weak, so they bet hands that would fold to your bet. Then you call or raise.",
    example: "You flop a set of 7s against an aggressive player. Check, let them bet their A-K, then raise.",
    rule: "Trap players who bet a lot. Against cautious players, just bet your strong hands.",
  },
  multiway: {
    title: "More players, stronger hands",
    idea: "Each extra player is another chance someone has you beaten. If each of three players beats you only 1 time in 5, at least one of them does about half the time.",
    example: "Top pair, weak kicker is often good against one player but is often behind when three others called before the flop.",
    rule: "With several players in, bet your strong hands, check your medium ones, and bluff much less.",
  },
};

/**
 * What one decision was about. When it went wrong, it's about what you
 * should have done; when it went right, about what you did.
 */
export function conceptOf(d: Pick<DecisionReview, "thought" | "verdict" | "took" | "best" | "purpose" | "strength">): Concept | undefined {
  if (d.thought.kind === "chart") return "starting-hands";
  const wrong = d.verdict === "mistake" || d.verdict === "small-mistake";
  const typeOf = (l: string) => l.split(" ")[0].toLowerCase();
  if (wrong && typeOf(d.took) === typeOf(d.best) && /\d/.test(d.best)) return "bet-size";
  if (wrong && (d.strength?.someoneBeatsYou ?? 0) >= 0.4 && /^(Bet|Raise|Call|All-in)/.test(d.took)) return "multiway";
  const p = wrong ? d.purpose?.best : d.purpose?.mine;
  if (!p) return d.thought.street === "preflop" ? "pot-odds" : undefined;
  switch (p.purpose) {
    case "value":
    case "protection":
      return "value-bet";
    case "bluff":
      return "bluff";
    case "semi-bluff":
      return "semi-bluff";
    case "c-bet":
      return "c-bet";
    case "trap":
      return "trap";
    case "pot-control":
      return "pot-control";
    case "free-card":
    case "give-up":
      return "free-card";
    case "fold":
      // Folding a made hand that was beaten is the "strong isn't best" lesson.
      return /^(Two Pair|Three of a Kind|Straight|Flush|Full House|Pair)/i.test(d.thought.myHand) && wrong ? "hand-strength" : "pot-odds";
    default:
      return "pot-odds";
  }
}

export interface HandLesson {
  concept: Concept;
  lesson: Lesson;
  /** You got it right (good or close) or missed it. */
  got: boolean;
}

/** The lesson of a hand: the concept behind its key decision. */
export function lessonOfHand(r: HandReview): HandLesson | undefined {
  const d = keyDecision(r);
  if (!d) return undefined;
  const concept = d.concept ?? conceptOf(d);
  if (!concept) return undefined;
  return { concept, lesson: LESSONS[concept], got: d.verdict === "good" || d.verdict === "close" };
}

export interface ConceptTally {
  concept: Concept;
  lesson: Lesson;
  good: number;
  missed: number;
}

/** Every decision this session grouped by idea: what you're getting right and what keeps going wrong. */
export function sessionLessons(reviews: Record<number, HandReview>): ConceptTally[] {
  const tally = new Map<Concept, ConceptTally>();
  for (const r of Object.values(reviews))
    for (const d of r.decisions) {
      const c = d.concept ?? conceptOf(d);
      if (!c) continue;
      const t = tally.get(c) ?? { concept: c, lesson: LESSONS[c], good: 0, missed: 0 };
      if (d.verdict === "mistake" || d.verdict === "small-mistake") t.missed++;
      else t.good++;
      tally.set(c, t);
    }
  return [...tally.values()].sort((a, b) => b.missed - a.missed || b.good + b.missed - (a.good + a.missed));
}
