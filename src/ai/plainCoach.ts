/**
 * Plain-English coaching: short, jargon-free notes about one decision.
 *
 * Instead of ranges, equity and EV it talks about people: what the other
 * players' betting says about how they feel, how your move makes them feel,
 * and one simple thing to remember next time.
 */
import type { PlayerAction } from "@/engine/types";
import { chance, handName, plainHolding } from "./plain";
import type { OpponentSummary, Thought } from "./rangeBot";

export type PlainVerdict = "good" | "close" | "small-mistake" | "mistake";

export interface PlainCoaching {
  /** One short line: was it right, and if not what to do instead. */
  headline: string;
  /** What the other players' betting says about how they feel. */
  table: string;
  /** Your hand, in everyday words. */
  you: string;
  /** One thing to remember next time. */
  tip: string;
}

type Feel = "monster" | "strong" | "unsure" | "chasing" | "weak";

/** The strongest feeling in a read: what the bulk of their likely hands feel like. */
function feelOf(read: OpponentSummary | undefined): Feel {
  const top = [...(read?.breakdown ?? [])].sort((a, b) => b.share - a.share)[0]?.label ?? "";
  if (top.startsWith("two pair") || top.startsWith("premium")) return "monster";
  if (top.startsWith("top pair") || top.startsWith("strong")) return "strong";
  if (top.startsWith("draws")) return "chasing";
  if (top.startsWith("nothing") || top.startsWith("weak") || top.startsWith("speculative")) return "weak";
  return "unsure";
}

const FEEL_TEXT: Record<Feel, string> = {
  monster: "they feel really strong",
  strong: "they feel good about their hand",
  unsure: "they aren't sure where they stand",
  chasing: "they're hoping to hit a card",
  weak: "they're feeling weak",
};

/** "Bet 200 (75% pot) on the river" → what they did, in a few words. */
function describeMove(text: string): { verb: "bet" | "raise" | "call" | "check" | "allin" | "other"; big: boolean; small: boolean; phrase: string } {
  const allIn = /all-in/i.test(text);
  const potShare = Number(text.match(/\((\d+)% pot/)?.[1] ?? NaN);
  const big = allIn || potShare >= 70;
  const small = potShare <= 35;
  const street = text.match(/on the (\w+)/)?.[1];
  const when = street ? ` on the ${street}` : "";
  if (allIn) return { verb: "allin", big, small: false, phrase: `went all-in${when}` };
  if (/^bet/i.test(text)) return { verb: "bet", big, small, phrase: `${big ? "bet big" : small ? "made a small bet" : "bet"}${when}` };
  if (/^opened/i.test(text)) return { verb: "raise", big: true, small: false, phrase: "raised first, before the flop" };
  if (/^raised over a limp/i.test(text)) return { verb: "raise", big: true, small: false, phrase: "raised after someone just called" };
  if (/^raised|^\d-bet/i.test(text)) return { verb: "raise", big: true, small: false, phrase: `${/^\d-bet/.test(text) ? "re-raised" : "raised"}${when || (/from /.test(text) ? " before the flop" : "")}` };
  if (/^limped/i.test(text)) return { verb: "call", big: false, small: true, phrase: "just called the big blind" };
  if (/^called/i.test(text)) return { verb: "call", big, small, phrase: `called${when || (/from /.test(text) ? " before the flop" : "")}` };
  if (/^checked/i.test(text)) return { verb: "check", big: false, small: false, phrase: /option/.test(text) ? "checked instead of raising" : `checked${when}` };
  return { verb: "other", big: false, small: false, phrase: "played along" };
}

/** How the opponent who mattered most is feeling, judged from their last move. */
function tableLine(t: Thought): { line: string; feel: Feel } {
  const read = t.reads.find((r) => r.steps.length) ?? t.reads[0];
  if (!read) return { line: "Nobody had shown much yet, so there was little to go on.", feel: "unsure" };
  const feel = feelOf(read);
  if (!read.steps.length) return { line: `${read.name} hasn't shown much yet, so it's hard to tell how they feel.`, feel: "unsure" };
  const lastStep = read.steps.at(-1)!;
  const last = lastStep.text;
  const earlier = lastStep.street !== t.street;
  const move = describeMove(last);
  const who = earlier ? `Earlier, ${read.name}` : read.name;
  const others = t.reads.length > 1 ? ` (${t.reads.length - 1} other player${t.reads.length > 2 ? "s were" : " was"} still in too.)` : "";
  let line: string;
  switch (move.verb) {
    case "allin":
    case "raise":
      line = feel === "weak" ? `${who} ${move.phrase}. That's loud, but this player can be bluffing.` : `${who} ${move.phrase}. People don't do that unless ${FEEL_TEXT[feel === "unsure" ? "strong" : feel]}.`;
      break;
    case "bet":
      line = move.big
        ? `${who} ${move.phrase}. A big bet like that usually means ${feel === "monster" ? FEEL_TEXT.monster : feel === "weak" ? "a strong hand, though this player does bluff" : "they think they're ahead"}.`
        : `${who} ${move.phrase}. Small bets often mean ${FEEL_TEXT[feel === "monster" ? "strong" : feel]}.`;
      break;
    case "call":
      line = `${who} ${move.phrase}. They like their hand enough to stay, but not enough to raise.`;
      break;
    case "check":
      line = `${who} ${move.phrase}. Checking usually means ${FEEL_TEXT[feel === "monster" || feel === "strong" ? "unsure" : feel]}.`;
      break;
    default:
      line = `${read.name} hasn't shown much yet, so it's hard to tell how they feel.`;
  }
  return { line: line + others, feel };
}

/** "pair of nines" → "a pair of nines"; "no pair" and "two pair" stay as they are. */
function withArticle(text: string): string {
  if (/^(no |two |three |four |a |an )/.test(text)) return text;
  return /^[aeiou]/.test(text) ? `an ${text}` : `a ${text}`;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const SHOULD: Record<string, string> = {
  fold: "folded",
  check: "checked",
  call: "called",
  bet: "bet",
  raise: "raised",
  "all-in": "gone all-in",
};

function typeOf(label: string): string {
  if (label.startsWith("All-in")) return "all-in";
  return label.split(" ")[0].toLowerCase();
}

function headlineFor(verdict: PlainVerdict, took: string, best: string): string {
  const tookType = typeOf(took);
  const bestType = typeOf(best);
  if (verdict === "good") return `Good ${tookType === "all-in" ? "all-in" : tookType === "check" ? "check" : tookType === "call" ? "call" : tookType === "fold" ? "fold" : tookType}.`;
  if (verdict === "close") return `Close call: ${SHOULD[bestType] ? `you could have ${SHOULD[bestType]}` : best} instead.`;
  if (tookType === bestType) return `Right idea, wrong size: ${best} was better.`;
  return `You should have ${SHOULD[bestType] ?? best.toLowerCase()}.`;
}

/** Notes for "should I open / shove?" spots before the flop, where nobody has bet yet. */
function chartCoaching(t: Thought, took: PlayerAction, verdict: PlainVerdict, tookLabel: string, best: string, wasAllIn: boolean): PlainCoaching {
  const chart = t.chart!;
  const hand = handName(t.myHand);
  const inRange = chart.strength >= 1 - chart.width;
  const pos = chart.position;
  const early = pos.startsWith("UTG") || pos === "LJ" || pos === "HJ";
  const late = pos === "BTN" || pos === "CO";
  const blinds = pos === "SB" || pos === "BB";

  let table: string;
  if (chart.mode === "push") {
    table = `With only ${Math.round(chart.bbs ?? 0)} big blinds left, an all-in is scary for everyone else: they have to risk a lot to call, so they only do it with good hands.`;
  } else if (took.type === "check" || (blinds && chart.width <= 0.15)) {
    table = "Nobody raised, so the other players aren't showing much strength.";
  } else if (early) {
    table = "Lots of players still act after you. Someone will often wake up with a better hand.";
  } else if (late) {
    table = "Only a few players act after you. They usually have nothing special and will often just give up.";
  } else if (blinds) {
    table = "You'll have to act first for the rest of the hand, which makes it harder to read everyone else.";
  } else {
    table = "About half the table still acts after you.";
  }

  const you = `You had ${hand}. ${inRange ? "That's good enough to play from your seat." : "That's not good enough to play from your seat."}`;

  let tip: string;
  if (chart.mode === "push") {
    tip = took.type === "raise" && !wasAllIn
      ? "When you're short on chips, go all-in or fold. Small raises just leave you stuck."
      : inRange ? "Short stack + decent hand = go all-in before the blinds eat you." : "Short stack + weak hand = fold and wait for a better one.";
  } else if (took.type === "call" && !verdictIsGood(verdict)) {
    tip = "If a hand is worth playing, raise it. Just calling lets everyone in cheaply.";
  } else if (inRange) {
    tip = early ? "Early seat? Play your strong hands and raise them." : "Good hand, nobody raised yet: raise and take control.";
  } else {
    tip = early ? "Early seat? Only play your best hands. Folding is fine." : "Weak hand? Folding costs you nothing. Wait for a better spot.";
  }

  return { headline: headlineFor(verdict, tookLabel, best), table, you, tip };
}

function verdictIsGood(v: PlainVerdict) {
  return v === "good" || v === "close";
}

/** Plain coaching for one of your decisions. */
export function plainCoaching(
  t: Thought,
  took: PlayerAction,
  tookLabel: string,
  best: string,
  verdict: PlainVerdict,
  wasAllIn: boolean,
): PlainCoaching {
  if (t.kind === "chart" && t.chart) return chartCoaching(t, took, verdict, tookLabel, best, wasAllIn);

  const { line: table, feel } = tableLine(t);
  const eq = t.equity ?? 0;
  const need = t.requiredEquity ?? t.potOdds;
  const holding = t.street === "preflop" ? handName(t.myHand) : withArticle(plainHolding(t.myHand));
  let you = `You had ${holding}. You'd win ${chance(eq)}.`;
  if (need !== undefined && need > 0) {
    you += eq >= need ? " That's enough to keep going for this price." : " That's not enough for the price of calling.";
  }

  const bestType = typeOf(best);
  const tookType = typeOf(tookLabel);
  const bestOpt = t.options.find((o) => o.label === best);
  const myOpt = t.options.find((o) => o.label === tookLabel);
  const aggressive = (x: string) => x === "bet" || x === "raise" || x === "all-in";
  const valueBet = (bestOpt?.equityWhenCalled ?? myOpt?.equityWhenCalled ?? 0) >= 0.5 || eq >= 0.55;

  let tip: string;
  if (verdict === "good") {
    if (tookType === "fold") tip = "Saving chips is just as good as winning them.";
    else if (tookType === "call") tip = "Calling is fine when the price is cheap and you have a fair shot.";
    else if (tookType === "check") tip = "No need to bet just to bet. Checking keeps the pot small when you're unsure.";
    else if (valueBet) tip = "When you're probably ahead, bet. Their worse hands will pay you.";
    else tip = "When they look weak, a bet can make them give up. Just don't overdo it.";
  } else if (bestType === "fold") {
    tip = feel === "monster" || feel === "strong"
      ? "When someone bets like they mean it and you have little, let it go."
      : "If you can't beat much and they won't give up, folding saves chips.";
  } else if (bestType === "call") {
    tip = tookType === "fold"
      ? "Don't give up too easily. If the price is cheap and you have a fair shot, stick around."
      : "Raising here only gets called by hands that beat you. Just call.";
  } else if (bestType === "check") {
    tip = "Only bet if worse hands will call or better hands will fold. If neither will happen, check.";
  } else if (aggressive(bestType) && aggressive(tookType)) {
    tip = "Betting was right; the size matters too. Pick a size that the hands you want can still call.";
  } else if (aggressive(bestType)) {
    tip = valueBet
      ? "You were probably ahead. Bet and make them pay to keep playing."
      : "They looked weak. A bet would often have made them give up.";
  } else {
    tip = "Think about what they likely have before you act.";
  }

  return { headline: headlineFor(verdict, tookLabel, best), table, you, tip };
}

/** The coaching as one paragraph, for places that can only show text. */
export function coachingText(c: PlainCoaching): string {
  return [c.headline, c.table, c.you, c.tip].map(cap).join(" ");
}
