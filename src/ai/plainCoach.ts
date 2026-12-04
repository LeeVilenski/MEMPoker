/**
 * Plain-English coaching: short, jargon-free notes about one decision.
 *
 * Instead of ranges, equity and EV it talks about people: what the other
 * players' betting says about how they feel, how your move makes them feel,
 * and one simple thing to remember next time.
 */
import type { PlayerAction } from "@/engine/types";
import { CLASS_PERCENTILE } from "./combos";
import { openWidth } from "./likelihood";
import { chance, fractionText, handName, outsChance, plainHolding, potShare, priceSentence, raiseShare, bluffSentence, timesIn } from "./plain";
import type { OpponentSummary, OptionEval, Thought } from "./rangeBot";
import type { HandVsRange, LadderRung, RungKey } from "./handVsRange";
import type { PurposeResult } from "./betPurpose";

/** What the coach worked out about each opponent (see coach.ts StrengthReport). */
export interface StrengthContext {
  opponents: { name: string; position: string; vs?: HandVsRange; preflop?: string }[];
  someoneBeatsYou?: number;
  key?: string;
  helps?: { cards: number[]; text: string };
}

export type PlainVerdict = "good" | "close" | "small-mistake" | "mistake";

/** What the coach knows about the plan a decision belonged to. */
export interface PlanContext {
  plan?: "trap" | "set-up-check-raise" | "check-raise" | "check-call";
  followUp?: "they-bet" | "they-checked" | "they-folded" | "they-called";
  /** The opponent the plan was aimed at. */
  opponent?: string;
  /** Your previous decision on an earlier street: how often you'd have won then. */
  before?: { street: string; equity: number };
  /** Your hand against each opponent's likely hands. */
  strength?: StrengthContext;
  /** The purpose of your play and of the best play. */
  purpose?: { mine: PurposeResult; best: PurposeResult };
}

export interface PlainCoaching {
  /** One short line: was it right, and if not what to do instead. */
  headline: string;
  /** What the other players' betting says about how they feel. */
  table: string;
  /** Your hand, in everyday words. */
  you: string;
  /** One thing to remember next time. */
  tip: string;
  /** The numbers behind the verdict, in plain words (e.g. "risks 2,700 to win 3,600…"). */
  maths?: string;
  /** How your betting so far makes you look to the others, when it matters to this decision. */
  image?: string;
  /** What the decision mostly came down to; shown first. Before the flop it's usually your cards. */
  focus?: "hand" | "table";
  /** How your hand stacks up against what they likely have, with example hands (after the flop). */
  strength?: string;
  /** What it costs and what it has to achieve: call price, or what a bluff needs. */
  price?: string;
  /** Why the best play is best: its purpose (value, bluff, c-bet…) with example hands. */
  why?: string;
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

/** 75 → "three-quarters of the pot". */
function potShareWords(pct: number): string {
  return potShare(pct, 100);
}

/** "Bet 200 (75% pot) on the river" → what they did, in a few words. */
function describeMove(text: string): { verb: "bet" | "raise" | "call" | "check" | "allin" | "other"; big: boolean; small: boolean; phrase: string } {
  const allIn = /all-in/i.test(text);
  const potShare = Number(text.match(/\((\d+)% pot/)?.[1] ?? NaN);
  const big = allIn || potShare >= 70;
  const small = potShare <= 35;
  const street = text.match(/on the (\w+)/)?.[1] ?? text.match(/^Checked the (flop|turn|river)/)?.[1];
  const when = street ? ` on the ${street}` : "";
  if (allIn) return { verb: "allin", big, small: false, phrase: `went all-in${when}` };
  if (/^bet/i.test(text)) {
    const size = Number.isFinite(potShare) && /\(\d+% pot\)/.test(text) ? potShareWords(potShare) : big ? "big" : small ? "small" : "";
    return { verb: "bet", big, small, phrase: `bet ${size}${when}`.replace("bet  ", "bet ") };
  }
  if (/^opened/i.test(text)) return { verb: "raise", big: true, small: false, phrase: "raised first, before the flop" };
  if (/^raised over a limp/i.test(text)) return { verb: "raise", big: true, small: false, phrase: "raised after someone just called" };
  if (/^raised|^\d-bet/i.test(text)) return { verb: "raise", big: true, small: false, phrase: `${/^\d-bet/.test(text) ? "re-raised" : "raised"}${when || (/from /.test(text) ? " before the flop" : "")}` };
  if (/^limped/i.test(text)) return { verb: "call", big: false, small: true, phrase: "just called the big blind" };
  if (/^called/i.test(text)) {
    const facing = Number(text.match(/\((\d+)% pot bet/)?.[1] ?? NaN);
    const size = Number.isFinite(facing) ? ` a bet of ${potShareWords(facing)}` : "";
    return { verb: "call", big, small, phrase: `called${size}${when || (/from /.test(text) ? " before the flop" : "")}` };
  }
  if (/^checked/i.test(text)) return { verb: "check", big: false, small: false, phrase: /option/.test(text) ? "checked instead of raising" : `checked${when}` };
  return { verb: "other", big: false, small: false, phrase: "played along" };
}

/** How the opponent who mattered most is feeling, judged from their last move. */
function tableLine(t: Thought, strength?: StrengthContext): { line: string; feel: Feel; smallBet?: boolean } {
  // The player who just acted on this street matters most; otherwise the first one who acted.
  const read = t.reads.find((r) => r.steps.at(-1)?.street === t.street) ?? t.reads.find((r) => r.steps.length) ?? t.reads[0];
  if (!read) return { line: "Nobody had shown much yet, so there was little to go on.", feel: "unsure" };
  const feel = feelOf(read);
  if (!read.steps.length) return { line: `${read.name} hasn't shown much yet, so it's hard to tell how they feel.`, feel: "unsure" };
  const lastStep = read.steps.at(-1)!;
  const last = lastStep.text;
  const earlier = lastStep.street !== t.street;
  const move = describeMove(last);
  const who = earlier ? `Earlier, ${read.name}` : read.name;
  // Players who haven't acted yet aren't "in" the pot: they're still to act.
  const waiting = t.reads.filter((x) => !x.steps.length).length;
  const others = waiting ? ` (${waiting} player${waiting > 1 ? "s" : ""} still to act after you.)` : "";
  let line: string;
  switch (move.verb) {
    case "allin":
    case "raise":
      line = feel === "weak" ? `${who} ${move.phrase}. That's loud, but this player can be bluffing.` : `${who} ${move.phrase}. People don't do that unless ${FEEL_TEXT[feel === "unsure" ? "strong" : feel]}.`;
      break;
    case "bet":
      line = move.big
        ? `${who} ${move.phrase}. A big bet like that usually means ${feel === "monster" ? FEEL_TEXT.monster : feel === "weak" ? "a strong hand, though this player does bluff" : "they think they're ahead"}.`
        : move.small
          ? `${who} ${move.phrase}. Small bets often mean ${FEEL_TEXT[feel === "monster" ? "strong" : feel]}.`
          : `${who} ${move.phrase}. A medium-sized bet like that usually means ${FEEL_TEXT[feel === "monster" ? "strong" : feel]}.`;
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
  const examples = handsLike(strength?.opponents.find((o) => o.name === read.name));
  if (examples) line += ` ${examples}`;
  const rest = t.reads.filter((x) => x !== read && x.steps.length);
  if (rest.length) {
    const more = rest.slice(0, 2).map((x) => ((ph) => `${x.steps.at(-1)!.street !== t.street && !/before the flop|on the /.test(ph) ? "Earlier, " : ""}${x.name} ${ph}.`)(describeMove(x.steps.at(-1)!.text).phrase)).join(" ");
    const n = rest.length + 1;
    line += ` ${more} With ${n} players still in, at least one of them often has something decent.`;
  } else if (t.reads.length > 1) {
    line += others;
  }
  // The feeling the reader was told, so the tip never contradicts it.
  const shown: Feel =
    move.verb === "raise" || move.verb === "allin" || (move.verb === "bet" && move.big)
      ? feel === "weak" ? "weak" : feel === "monster" ? "monster" : "strong"
      : move.verb === "check"
        ? feel === "monster" || feel === "strong" ? "unsure" : feel
        : move.verb === "bet"
          ? feel === "monster" ? "strong" : feel
          : feel;
  return { line, feel: shown, smallBet: !earlier && move.verb === "bet" && move.small };
}

/** "pair of nines" → "a pair of nines"; "no pair" and "two pair" stay as they are. */
function withArticle(text: string): string {
  if (/^(no |two |three |four |a |an |\w+ high\b)/.test(text)) return text;
  return /^[aeiou]/.test(text) ? `an ${text}` : `a ${text}`;
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A made hand of two pair or better: strong, though not always best. */
const STRONG_MADE = /^(Two Pair|Three of a Kind|Straight|Flush|Full House|Four of a Kind)/i;

/** You hold a real pair or better (not just a draw, high cards, or the board's pair). */
export function hasMadeHand(myHand: string): boolean {
  return /^(Pair|Two Pair|Three of a Kind|Straight|Flush|Full House|Four of a Kind)/i.test(myHand);
}

/** "Two Pair, Jacks and Sevens" → "Two pair"; "Pair of Tens" → "A pair of tens". */
function handShort(myHand: string): string {
  const head = myHand.split(/[,+]/)[0].trim();
  if (/^Pair of/i.test(head)) return `A ${head.toLowerCase()}`;
  return cap(head.toLowerCase());
}

/**
 * Suited aces play better than their raw rank: the ace blocks AA and AK, they
 * make the nut flush (the small ones make straights too), and raising them
 * keeps your range looking strong, which makes later bluffs work.
 */
export function isSuitedAce(cls: string): boolean {
  return /^A[2-9T]s$/.test(cls);
}

const RANK_VALUE: Record<string, number> = { A: 14, K: 13, Q: 12, J: 11, "10": 10, T: 10 };

/**
 * Lots of straight or flush draws possible (before the river)? Takes the
 * board as shown, e.g. ["8♦", "5♠", "K♣", "7♥"].
 */
export function drawHeavyBoard(board: string[]): boolean {
  if (board.length < 3 || board.length >= 5) return false;
  const suits = new Map<string, number>();
  const ranks = new Set<number>();
  for (const c of board) {
    const suit = c.slice(-1);
    const r = c.slice(0, -1);
    suits.set(suit, (suits.get(suit) ?? 0) + 1);
    const v = RANK_VALUE[r] ?? Number(r);
    ranks.add(v);
    if (v === 14) ranks.add(1);
  }
  if ([...suits.values()].some((n) => n >= 2)) return true;
  for (let lo = 1; lo <= 10; lo++) {
    let n = 0;
    for (let v = lo; v < lo + 5; v++) if (ranks.has(v)) n++;
    if (n >= 3) return true;
  }
  return false;
}

/**
 * How your betting so far makes you look, and what that does to them: a
 * strong-looking line gets more folds, a weak-looking one gets called.
 */
export function imageLine(t: Thought): string | undefined {
  const im = t.image;
  if (!im || !im.story.length) return undefined;
  const first = im.story[0];
  const seat = first.match(/from (\S+)$/)?.[1] ?? "";
  const early = /^UTG/.test(seat);
  let pre: string;
  if (/^Opened|^Raised over a limp/.test(first)) pre = `You raised first before the flop${early ? " from an early seat" : ""}`;
  else if (/^\d-bet/.test(first)) pre = "You re-raised before the flop";
  else if (/^Limped/.test(first)) pre = "You just called the big blind before the flop";
  else if (/^Called/.test(first)) pre = "You called a raise before the flop";
  else if (/^Checked the big blind/.test(first)) pre = "You checked your big blind";
  else return undefined;
  const later = im.story.slice(1);
  const since = later.some((x) => /^Bet|^Raised/.test(x)) ? ", and you've bet since" : later.length ? ", and you've only checked or called since" : "";
  if (im.edge >= 0.58)
    return `${pre}${since}, so they'll put you on a strong hand. The hands you're representing beat theirs ${chance(im.edge)} on this board, so a bet from you is believable: they'll fold more than they would to a weaker-looking line.`;
  if (im.edge <= 0.42)
    return `${pre}${since}, so they don't put you on much. The hands you're representing beat theirs only ${chance(im.edge)}, so they'll call your bets more and fold less.`;
  return `${pre}${since}. What you're representing is about level with what they hold, so your story alone won't push them off a hand.`;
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

/** The chips in a "Bet 3000" / "Raise to 1900" label. */
function amountOf(label: string): number | undefined {
  const m = label.match(/(\d[\d,]*)\s*$/);
  return m ? Number(m[1].replace(/,/g, "")) : undefined;
}

/** "bigger" or "smaller": which way the better size went. */
export function sizeDirection(took: string, best: string): "bigger" | "smaller" | undefined {
  const a = amountOf(took);
  const b = amountOf(best);
  if (a === undefined || b === undefined || a === b) return undefined;
  return b > a ? "bigger" : "smaller";
}

function headlineFor(verdict: PlainVerdict, took: string, best: string, t?: Thought): string {
  const tookType = typeOf(took);
  const bestType = typeOf(best);
  // "a third of the pot (800)": sizes in terms of the pot, chips in brackets.
  const c = t?.context;
  const sized = (label: string) => {
    const x = amountOf(label);
    if (x === undefined) return label;
    if (!c || c.pot <= 0) return x.toLocaleString("en-GB");
    return `${raiseShare(x, c.heroCommittedStreet, c.callAmount, c.pot)} (${x.toLocaleString("en-GB")})`;
  };
  if (verdict === "good") return `Good ${tookType === "all-in" ? "all-in" : tookType === "check" ? "check" : tookType === "call" ? "call" : tookType === "fold" ? "fold" : tookType}.`;
  if (verdict === "close" && (took === best || (tookType === bestType && !/\d/.test(best)))) return `Close call: this hand is borderline here, but ${tookType === "raise" ? "raising" : tookType === "fold" ? "folding" : tookType === "call" ? "calling" : tookType === "check" ? "checking" : "it"} is fine.`;
  if (verdict === "close" && tookType === bestType && amountOf(best) !== undefined && amountOf(took) !== undefined)
    return `Close call: ${tookType === "raise" ? "raising" : "betting"} ${sized(best)} was a touch better than ${sized(took)}.`;
  if (verdict === "close" && tookType === bestType) return `Close call: ${best.replace(/^Raise to/, "raising to").replace(/^Bet/, "betting")} was a touch better.`;
  if (verdict === "close") return `Close call: ${SHOULD[bestType] ? `you could have ${SHOULD[bestType]}` : best} instead.`;
  if (tookType === bestType) {
    const dir = sizeDirection(took, best);
    const verb = tookType === "raise" ? "raise" : "bet";
    return dir
      ? `Right idea, but ${verb} ${dir}: ${verb === "raise" ? "raising" : "betting"} ${sized(best)} was better than ${sized(took)}.`
      : `Right idea, wrong size: ${best} was better.`;
  }
  return `You should have ${SHOULD[bestType] ?? best.toLowerCase()}.`;
}

/** Notes for "should I open / shove?" spots before the flop, where nobody has bet yet. */
function chartCoaching(t: Thought, took: PlayerAction, verdict: PlainVerdict, tookLabel: string, best: string, wasAllIn: boolean): PlainCoaching {
  const chart = t.chart!;
  const hand = handName(t.myHand);
  const inRange = chart.strength >= 1 - chart.width;
  const pos = chart.position;
  const early = pos.startsWith("UTG");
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

  const suitedAce = chart.mode !== "push" && isSuitedAce(t.myHand) && !inRange && chart.strength >= 1 - chart.width * 1.4;
  const edge = chart.mode !== "push" && !inRange && chart.strength >= 1 - chart.width * 1.25;
  const you = suitedAce
    ? `You had ${hand}. On raw strength it's just outside the usual hands for your seat, but suited aces are worth raising: holding an ace makes it less likely anyone has aces or ace-king, and it can make the best possible flush.`
    : edge
      ? `You had ${hand}. It's right on the edge of the hands worth playing from your seat: raising and folding are about equal.`
      : `You had ${hand}. ${inRange ? "That's good enough to play from your seat." : "That's not good enough to play from your seat."}`;

  // Tips follow what was right: your action if it was good, otherwise the better one.
  const right = verdict === "good" ? typeOf(tookLabel) : typeOf(best);
  let tip: string;
  if (suitedAce && took.type !== "call") {
    tip = "Raising from an early seat makes you look strong. That makes your bets after the flop believable, even when you miss.";
  } else if (edge && took.type === "raise" && verdict !== "good") {
    tip = "Edge hands: raise some, fold some, but don't just call. Prefer the ones that play well after the flop, like suited aces and suited connectors.";
  } else if (chart.mode === "push") {
    tip = took.type === "raise" && !wasAllIn
      ? "When you're short on chips, go all-in or fold. Small raises just leave you stuck."
      : right === "fold" ? "Short stack + weak hand = fold and wait for a better one." : "Short stack + decent hand = go all-in before the blinds eat you.";
  } else if (right === "check") {
    tip = "Nobody raised, so you see the flop for free. No need to raise a so-so hand.";
  } else if (took.type === "call" && right === "raise") {
    tip = "If a hand is worth playing, raise it. Just calling lets everyone in cheaply.";
  } else if (right === "raise" || right === "all-in") {
    tip = early ? "Early seat? Play your strong hands and raise them." : blinds && took.type !== "fold" ? "A strong hand in the blinds is worth a raise, even after others just called." : "Good hand, nobody raised yet: raise and take control.";
  } else {
    tip = early ? "Early seat? Only play your best hands. Folding is fine." : "Weak hand? Folding costs you nothing. Wait for a better spot.";
  }

  const headline =
    edge && !suitedAce && took.type === "raise" && verdict === "close"
      ? "Close call: raising and folding are about equal with this hand here. Either is fine; just don't limp."
      : headlineFor(verdict, tookLabel, best, t);
  return { headline, table, you, tip, focus: "hand" };
}


/** Players left to act behind a seat if it were first in, from its position name. */
function playersBehind(position: string, seats: number): number | undefined {
  const fixed: Record<string, number> = { BTN: 2, CO: 3, HJ: 4, LJ: 5 };
  if (position in fixed) return fixed[position];
  const utg = position.match(/^UTG(?:\+(\d))?$/);
  if (utg) return seats - 1 - Number(utg[1] ?? 0);
  return undefined; // the blinds: different rules
}

function seatPhrase(position: string): string {
  if (position === "BTN") return "the dealer seat";
  if (position === "CO") return "a late seat";
  if (position === "HJ" || position === "LJ") return "a middle seat";
  return "an early seat";
}

/**
 * Facing a raise before the flop: would this hand be worth playing from this
 * seat even if nobody had raised? Separates "never playable here" from
 * "playable, but not against a raise".
 */
function openableHere(t: Thought): { openable: boolean; seat: string } | undefined {
  const c = t.context;
  if (!c || t.street !== "preflop") return undefined;
  const behind = playersBehind(c.heroPosition, c.seats ?? 9);
  const strength = CLASS_PERCENTILE[t.myHand];
  if (behind === undefined || strength === undefined) return undefined;
  return { openable: strength >= 1 - openWidth(behind, (c.seats ?? 9) === 2), seat: seatPhrase(c.heroPosition) };
}

/** Plain coaching for one of your decisions. */
export function plainCoaching(
  t: Thought,
  took: PlayerAction,
  tookLabel: string,
  best: string,
  verdict: PlainVerdict,
  wasAllIn: boolean,
  ctx: PlanContext = {},
): PlainCoaching {
  const c = baseCoaching(t, took, tookLabel, best, verdict, wasAllIn, ctx);
  if (t.kind === "chart") return c;
  const key = keyOf(ctx.strength);
  const strength = strengthText(ctx.strength, t);
  const price = priceText(t, tookLabel, best, verdict, ctx.purpose);
  const why = whyText(t, tookLabel, best, verdict, ctx.purpose, key?.vs);
  return { ...c, ...(strength && { strength }), ...(price && { price }), ...(why && { why }) };
}

/**
 * The concrete rows for a decision you haven't made yet (the live hand
 * helper): how strong your hand is, what they likely have, the price, and,
 * when asked, why the best play is best.
 */
export function liveRows(
  t: Thought,
  strength: StrengthContext | undefined,
  best?: { label: string; purpose?: PurposeResult },
): Pick<PlainCoaching, "strength" | "price" | "why" | "table"> {
  const key = keyOf(strength);
  const table = tableLine(t, strength).line;
  const out: Pick<PlainCoaching, "strength" | "price" | "why" | "table"> = { table };
  const st = strengthText(strength, t);
  if (st) out.strength = st;
  // Facing a bet the price is the same whatever you choose; otherwise it's about the suggested bet.
  const facing = (t.context?.callAmount ?? 0) > 0;
  const price = facing || best ? priceText(t, best?.label ?? "", best?.label ?? "", "good", best?.purpose ? { mine: best.purpose, best: best.purpose } : undefined) : undefined;
  if (price) out.price = price;
  if (best?.purpose) {
    const why = whyText(t, best.label, best.label, "good", { mine: best.purpose, best: best.purpose }, key?.vs);
    if (why) out.why = why;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Hands, prices and reasons: the concrete rows
// ---------------------------------------------------------------------------

const RUNG_NOUN: Record<RungKey, string> = {
  "straight-flush": "a straight flush",
  quads: "four of a kind",
  "full-house": "a full house",
  flush: "a flush",
  straight: "a straight",
  trips: "three of a kind",
  "two-pair": "two pair",
  "top-pair": "top pair",
  "lower-pair": "a smaller pair",
  draw: "a draw",
  nothing: "nothing yet",
};

function keyOf(strength?: StrengthContext) {
  return strength?.opponents.find((o) => o.name === strength.key) ?? strength?.opponents[0];
}

/** "AJs" → "A-J suited", "77" → "7-7", "KQo" → "K-Q". */
function classShort(cls: string): string {
  const r = (x: string) => (x === "T" ? "10" : x);
  if (cls.length === 2) return `${r(cls[0])}-${r(cls[1])}`;
  return `${r(cls[0])}-${r(cls[1])}${cls[2] === "s" ? " suited" : ""}`;
}

/** "About 15% of hands: from AA down to hands like 77, A9s, KJo." → words, no percentages. */
function preflopWords(summary: string): string | undefined {
  const body = summary.replace(/^About \d+% of hands: /, "").replace(/\.$/, "");
  if (body === summary || /^No hands/.test(summary)) return undefined;
  const words = body.replace(/\b([2-9TJQKA]{2}[so]?)\b/g, (m) => classShort(m));
  return /^from /.test(words) ? `Hands that play like this go ${words}.` : `Hands that play like this: ${words}.`;
}

/** One line of example hands for an opponent: "Hands that play like this: three of a kind (8♦8♠), top pair (K♣J♣)…" */
function handsLike(o?: StrengthContext["opponents"][number]): string | undefined {
  if (!o) return undefined;
  // After the flop the strength row names the hands; here only before it.
  return o.preflop ? preflopWords(o.preflop) : undefined;
}

/** "Kofi checked on the flop", "Paul called before the flop and hasn't acted yet on the flop". */
function didWhat(read: OpponentSummary | undefined, street: string): string {
  const last = read?.steps.at(-1);
  if (!last) return "hasn't acted yet";
  const ph = describeMove(last.text).phrase;
  if (last.street === street) return ph;
  const when = /before the flop|on the /.test(ph) ? ph : `${ph} ${last.street === "preflop" ? "before the flop" : `on the ${last.street}`}`;
  return `${when}, and hasn't acted yet on the ${street}`;
}

/** "K♣Q♣" → "K-Q": suits only matter for flushes. */
function ranksOnly(combo: string): string {
  const m = combo.match(/^(10|[2-9JQKA])[♣♦♥♠]\uFE0E?(10|[2-9JQKA])[♣♦♥♠]\uFE0E?$/);
  return m ? `${m[1]}-${m[2]}` : combo;
}

/** Suits only when they matter: "10♥9♥" (same suit: a flush draw) stays, "Q♣9♦" → "Q-9". */
function drawText(combo: string): string {
  const suits = combo.match(/[♣♦♥♠]/g);
  return suits && suits.length === 2 && suits[0] === suits[1] ? combo : ranksOnly(combo);
}

/** "a, b and c". */
function listAnd(xs: string[]): string {
  return xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0] ?? "";
}

/** The hands that beat you, across everyone still in: "any Jack (Q-J, J-10), a pocket pair (6-6)". */
function whatBeatsYou(strength: StrengthContext): string | undefined {
  const all = new Map<string, { share: number; examples: string[] }>();
  const opps = strength.opponents.filter((o) => o.vs);
  for (const o of opps) {
    for (const g of o.vs!.beatsBy) {
      const m = all.get(g.label) ?? { share: 0, examples: [] };
      m.share += g.share / opps.length;
      for (const e of g.examples) if (!m.examples.includes(e)) m.examples.push(e);
      all.set(g.label, m);
    }
  }
  const groups = [...all.entries()].filter(([, g]) => g.share >= 0.015).sort((a, b) => b[1].share - a[1].share).slice(0, 5);
  if (!groups.length) return undefined;
  return groups.map(([label, g]) => (g.examples.length ? `${label} (${g.examples.slice(0, 2).join(", ")})` : label)).join(", ");
}

/**
 * How your hand stacks up, one short line at a time (lines split by "\n"):
 * the verdict, what beats you, one line per player, and the cards that help.
 */
function strengthText(strength: StrengthContext | undefined, t: Thought): string | undefined {
  const key = keyOf(strength);
  if (!strength || !key?.vs) return undefined;
  const opps = strength.opponents.filter((o) => o.vs);
  const lines: string[] = [];
  const multi = opps.length >= 2 && strength.someoneBeatsYou !== undefined;
  const beaten = multi ? strength.someoneBeatsYou! : key.vs.beatsYou.share;
  const you = key.vs.yourHand;

  // 1. The verdict.
  const lead = beaten >= 0.6 ? "You're probably behind" : beaten <= 0.35 ? "You're probably ahead" : "It's close";
  if (multi && beaten < 0.05) {
    lines.push(`You're well ahead. You have ${you}, and almost nothing they'd play this way beats it.`);
  } else if (multi) {
    lines.push(`${lead}. You have ${you}, and one of the ${opps.length} players beats it right now about ${timesIn(beaten)}.`);
  } else if (beaten < 0.03 && key.vs.ties.share >= 0.2) {
    const same = [...new Set(key.vs.ties.examples.map(ranksOnly))].slice(0, 2).join(" or ");
    lines.push(`You can't lose much. You have ${you}: almost nothing ${key.name} would play this way beats it, but about ${fractionText(key.vs.ties.share)} of their hands are the same hand${same ? ` (${same})` : ""}, and then you'd split the pot.`);
  } else if (beaten < 0.03) {
    lines.push(`You're well ahead. You have ${you}, and almost nothing ${key.name} would play this way beats it.`);
  } else {
    lines.push(`${lead}. You have ${you}, and about ${fractionText(beaten)} of the hands ${key.name} would play this way beat it right now.`);
  }

  // 2. What beats you, in words.
  const beats = whatBeatsYou(strength);
  if (beats) lines.push(`What beats you: ${beats}.`);

  // 3. Each player: what they did, and how often they hold one of those hands.
  if (multi) {
    for (const o of opps) {
      const read = t.reads.find((r) => r.name === o.name);
      const share = o.vs!.beatsYou.share;
      const how = share < 0.03 ? "almost never has you beaten" : `has you beaten about ${timesIn(share)}`;
      lines.push(`${o.name} ${didWhat(read, t.street)}: ${how}.`);
    }
  } else {
    const read = t.reads.find((r) => r.name === key.name);
    if (read?.steps.length) lines.push(`${key.name} ${didWhat(read, t.street)}.`);
  }

  // 3b. Behind on paper, but not against everything: what you still beat (bluffs, draws, weaker pairs).
  const facing = (t.context?.callAmount ?? 0) > 0;
  if (beaten >= 0.35 && facing && key.vs.youBeat.share >= 0.05) {
    const ex = [...new Set(key.vs.youBeat.examples.map(drawText))].slice(0, 3).join(", ");
    lines.push(`But you still beat about ${fractionText(key.vs.youBeat.share)} of them${ex ? `, like ${ex}` : ""}: players do sometimes bet like this with a draw or a bluff.`);
  }

  // 4. Cards that help, when you're behind.
  const left = t.context?.board.length ?? 0;
  if (beaten >= 0.35 && strength.helps && left < 5) {
    const n = strength.helps.cards.length;
    if (n === 0) lines.push("Few cards help you: you need to improve a lot.");
    else if (strength.helps.text) {
      const c = outsChance(n, left);
      lines.push(`Cards that help: ${strength.helps.text} (${n} card${n > 1 ? "s" : ""}) would probably put you ahead. That's about ${timesIn(c.next)} on the next card.`);
    }
  }

  // 5. Ahead but they can catch up.
  if (beaten < 0.5 && key.vs.catchUp && key.vs.catchUp.share >= 0.1 && left < 5) {
    lines.push(`Careful: some hands you beat now can catch up on the next card, like ${[...new Set(key.vs.catchUp.examples.map(drawText))].slice(0, 2).join(" or ")}.`);
  }
  return lines.join("\n");
}

const n0p = (x: number) => Math.round(x).toLocaleString("en-GB");

/** The price row: what a call costs and needs, or what a bet has to achieve. */
function priceText(t: Thought, tookLabel: string, best: string, verdict: PlainVerdict, purpose?: PlanContext["purpose"]): string | undefined {
  const c = t.context;
  if (!c || (t.pots && t.pots.length > 1)) return undefined;
  if (c.callAmount > 0) {
    // Their bet as a share of the pot, when it's a plain bet into you.
    // Before the flop a raise is sized against the blinds, not the pot, so skip the comparison there.
    const theirBet = t.street !== "preflop" && c.heroCommittedStreet === 0 && c.pot > c.callAmount ? c.callAmount : undefined;
    return priceSentence(c.callAmount, c.pot, theirBet);
  }
  // Nobody bet yet: talk about the bet that mattered (yours if it was right, else the better one).
  const label = verdict === "good" ? tookLabel : best;
  const o = t.options.find((x) => x.label === label);
  if (!o || (o.action.type !== "bet" && o.action.type !== "raise")) return undefined;
  const x = o.action.to - c.heroCommittedStreet;
  const p = verdict === "good" ? purpose?.mine : purpose?.best;
  if (p && (p.purpose === "bluff" || p.purpose === "c-bet" || p.purpose === "semi-bluff")) {
    const folds = o.foldEquity !== undefined ? ` They'd fold about ${timesIn(o.foldEquity)}.` : "";
    return `${bluffSentence(x, c.pot)}${folds}`;
  }
  return `A bet of ${n0p(x)} is ${potShare(x, c.pot)} (${n0p(c.pot)} in the middle).`;
}

const PURPOSE_NOUN: Partial<Record<PurposeResult["purpose"], string>> = {
  value: "a value bet",
  protection: "a protection bet",
  "semi-bluff": "a semi-bluff",
  "c-bet": "a continuation bet",
  bluff: "a bluff",
  trap: "a trap",
  "pot-control": "pot control",
  "free-card": "taking a free card",
  "give-up": "giving up on this pot unless you improve",
};

const VERB_ING: Record<string, string> = { fold: "Folding", check: "Checking", call: "Calling", bet: "Betting", raise: "Raising", "all-in": "Going all-in" };

/** The why row: the purpose of the best play, with the hands that make it work. */
function whyText(t: Thought, tookLabel: string, best: string, verdict: PlainVerdict, purpose: PlanContext["purpose"], vs?: HandVsRange): string | undefined {
  if (!purpose) return undefined;
  const right = verdict === "good" ? purpose.mine : purpose.best;
  const rightLabel = verdict === "good" ? tookLabel : best;
  const verb = VERB_ING[typeOf(rightLabel)] ?? rightLabel;
  const noun = PURPOSE_NOUN[right.purpose];
  let text = noun ? `${verb} here is ${noun}. ${right.reason}` : right.reason;
  if (vs) {
    const ex = (xs: string[]) => [...new Set(xs.map(ranksOnly))].slice(0, 2).join(" and ");
    const beatsEx = vs.beatsBy.slice(0, 2).map((g) => (g.examples[0] ? `${g.label} (${g.examples[0]})` : g.label));
    if (right.purpose === "value" && vs.youBeat.examples.length) text += ` Hands like ${ex(vs.youBeat.examples)} can call, and you beat them.`;
    else if ((right.purpose === "bluff" || right.purpose === "semi-bluff") && vs.beatsYou.examples.length && vs.beatsYou.share >= 0.1)
      text += ` It works when hands that beat you, like ${listAnd(beatsEx)}, fold.`;
    else if (right.purpose === "c-bet") {
      const missed = vs.ladder.find((r) => r.key === "nothing" && r.share >= 0.1);
      if (missed?.examples.length) text += ` Their hands that missed, like ${ex(missed.examples)}, usually fold.`;
    } else if ((right.purpose === "pot-control" || right.purpose === "free-card") && beatsEx.length) text += ` If you bet, hands like ${listAnd(beatsEx)} call, and they beat you.`;
    else if (right.purpose === "fold" && beatsEx.length && vs.beatsYou.share >= 0.3) text += ` Their betting points to hands like ${listAnd(beatsEx)}.`;
  }
  // You had the wrong idea: name what your play was, so the difference is clear.
  if (verdict !== "good" && verdict !== "close" && purpose.mine.purpose !== purpose.best.purpose) {
    const mineType = typeOf(tookLabel);
    if (mineType === "bet" || mineType === "raise" || mineType === "all-in")
      text = `Your ${mineType === "all-in" ? "all-in" : mineType} was ${PURPOSE_NOUN[purpose.mine.purpose] ?? "a bet"}, but that didn't fit here. ${text}`;
  }
  return text;
}

function baseCoaching(
  t: Thought,
  took: PlayerAction,
  tookLabel: string,
  best: string,
  verdict: PlainVerdict,
  wasAllIn: boolean,
  ctx: PlanContext = {},
): PlainCoaching {
  if (t.kind === "chart" && t.chart) return chartCoaching(t, took, verdict, tookLabel, best, wasAllIn);
  const planned = planCoaching(t, verdict, tookLabel, best, ctx);
  if (planned) return { ...planned, image: planned.image ?? (ctx.plan === "check-raise" ? imageLine(t) : undefined), maths: planned.maths ?? mathsLine(t, tookLabel, best, ctx) };

  const { line: table, feel, smallBet } = tableLine(t, ctx.strength);
  const eq = t.equity ?? 0;
  const need = t.requiredEquity ?? t.potOdds;
  const holding = t.street === "preflop" ? handName(t.myHand) : withArticle(plainHolding(t.myHand));
  const tookT = typeOf(tookLabel);
  const bestT = typeOf(best);
  // Was folding the right answer? The wording must agree with the verdict, which
  // also counts what happens later in the hand, not just the raw win chance.
  const foldRight = verdict === "good" ? tookT === "fold" : bestT === "fold";
  let you = `You had ${holding}. You'd win ${chance(eq)}.`;
  if (t.pots && t.pots.length > 1) {
    // Side pots: an all-in player can only win the pot they paid into.
    you = `You had ${holding}. ${potsSentence(t.pots)}`;
    you += foldRight ? " Together that's not enough for the price of calling." : " Together that's enough for the price of calling.";
  } else if (need !== undefined && need > 0) {
    if (eq < need) you += " That's not enough for the price of calling.";
    else if (foldRight) you += " That's close to the price, but hands like this often lose more chips later in the hand.";
    else you += " That's enough to keep going for this price.";
  }
  // A hand that was ahead last street and isn't now: say what changed, so the
  // advice doesn't seem to flip for no reason.
  const activeRead = t.reads.find((r) => r.steps.length) ?? t.reads[0];
  const lastMove = activeRead?.steps.at(-1);
  const bigNow = !!lastMove && lastMove.street === t.street && describeMove(lastMove.text).big;
  if (ctx.before && ctx.before.street !== t.street && ctx.before.equity - eq >= 0.2 && (t.street === "turn" || t.street === "river")) {
    const card = t.context?.board.at(-1);
    you += ` On the ${ctx.before.street} you'd have won ${chance(ctx.before.equity)}. ${card ? `The ${card}` : "The new card"}${bigNow ? " and another big bet" : " and their betting"} change that.`;
    // An ace or king landing is exactly what an early raiser's hands are full of.
    const opened = /^Opened|^Raised over|-bet/.test(activeRead?.steps[0]?.text ?? "");
    if (card && opened && /^[AK]/.test(card)) you += ` Someone who raised before the flop often holds ${card.startsWith("A") ? "an ace" : "a king"}.`;
  }
  // Before the flop, facing a raise, the decision is mostly about your two cards.
  const preflop = t.street === "preflop";
  const blinds = t.context?.heroPosition === "SB" || t.context?.heroPosition === "BB";
  if (preflop && need !== undefined && need > 0) {
    const Hand = cap(holding);
    you = !foldRight
      ? `${Hand} is good enough to call this raise. Against the hands that raise, you'd win ${chance(eq)}.`
      : `${Hand} is too weak to call a raise. Against the hands that raise, you'd win only ${chance(eq)}${blinds ? ", and from the blinds you'd play the rest of the hand out of position" : ""}.`;
    // Rated fine, but folding was just as good: say it's a tie, not that the hand is strong.
    if (verdict === "good" && tookT === "call" && bestT === "fold")
      you = `${Hand} is borderline against this raise: calling and folding are about equal. Against the hands that raise, you'd win ${chance(eq)}.`;
    const open = openableHere(t);
    if (open && foldRight) {
      you = open.openable
        ? `You could raise ${holding} first from ${open.seat}, but it isn't strong enough to call someone who's already raised. Early raisers often have hands that beat it.`
        : `You wouldn't play ${holding} from ${open.seat} even if nobody had raised. The raise just makes it an easier fold.`;
    }
  }

  const bestType = typeOf(best);
  const tookType = typeOf(tookLabel);
  const bestOpt = t.options.find((o) => o.label === best);
  const myOpt = t.options.find((o) => o.label === tookLabel);
  const aggressive = (x: string) => x === "bet" || x === "raise" || x === "all-in";
  const valueBet = (bestOpt?.equityWhenCalled ?? myOpt?.equityWhenCalled ?? 0) >= 0.5 || eq >= 0.55;

  let tip: string;
  if (preflop && tookType === "fold" && verdict === "good") {
    tip = blinds
      ? "From the blinds you act first after the flop, so only defend with hands that play well: pairs, big cards and suited cards."
      : "Calling a raise needs a real hand: pairs, big aces and strong suited cards. Most hands should just fold.";
  } else if (preflop && bestType === "fold" && tookType === "call" && verdict !== "good") {
    tip = "Calling raises with weak hands slowly leaks chips. Fold and wait for a stronger one.";
  } else if (verdict === "good") {
    if (tookType === "fold") tip = "Saving chips is just as good as winning them.";
    else if (tookType === "call" && preflop && bestType === "fold") tip = "Close spots like this cost little either way. Folding the weaker ones keeps your later decisions easier.";
    else if (tookType === "call") tip = "Calling is fine when the price is cheap and you have a fair shot.";
    else if (tookType === "check") tip = "No need to bet just to bet. Checking keeps the pot small when you're unsure.";
    else if (valueBet) tip = "When you're probably ahead, bet. Their worse hands will pay you.";
    else tip = aggressionTip(t, feel, true);
  } else if (bestType === "fold" && STRONG_MADE.test(t.myHand)) {
    const bets = activeRead?.steps.filter((x) => x.street !== "preflop" && /^Bet|^Raised/.test(x.text)).length ?? 0;
    tip = `${handShort(t.myHand)} is a strong hand, but strong isn't the same as best. ${bets >= 2 ? "Big bets street after street usually mean" : "Betting like this usually means"} a hand that beats it, so let it go.`;
  } else if (bestType === "fold" && hasMadeHand(t.myHand) && (feel === "monster" || feel === "strong")) {
    tip = `${handShort(t.myHand)} is a fair hand, but against betting this strong it's usually behind. Let it go.`;
  } else if (bestType === "fold") {
    tip = smallBet && tookType === "call"
      ? "Even a small bet is too much to call when you can't beat much. Fold and save your chips."
      : feel === "monster" || feel === "strong"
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
    tip = valueBet ? "You were probably ahead. Bet and make them pay to keep playing." : aggressionTip(t, feel, false);
  } else {
    tip = "Think about what they likely have before you act.";
  }
  const bluffBet = myOpt && (myOpt.action.type === "bet" || myOpt.action.type === "raise") && (myOpt.equityWhenCalled ?? 0) < 0.5;
  const showdownBet =
    bluffBet && !aggressive(bestType) && eq >= 0.35 && (myOpt!.equityWhenCalled ?? 0) < Math.min(SHOWDOWN_CALLED, eq - 0.12);
  if (showdownBet && verdict !== "good") {
    tip = "A medium hand like this wins by getting to a showdown cheaply. Check, and only call if the price is right.";
  } else if (bluffBet && myOpt?.betterFoldRate !== undefined && hasMadeHand(t.myHand) && !STRONG_MADE.test(t.myHand)) {
    // A medium hand betting the river is really a bluff against the hands that beat it.
    tip = verdict === "good"
      ? "Betting a medium hand on the river turns it into a bluff, and here it works: their better hands fold often enough to pay for it."
      : "Betting a medium hand on the river turns it into a bluff: worse hands fold (you beat those anyway) and better hands call. It only pays if their better hands fold often, so check and take the showdown.";
  } else if (bluffBet && hasMadeHand(t.myHand) && verdict !== "good" && !aggressive(bestType)) {
    tip = `A ${tookType === "raise" ? "raise" : "bet"} for value only pays when worse hands call. Against this betting, most of the hands that call beat you.${bestType === "fold" ? " Here even a call costs too much, so fold." : bestType === "call" ? " Just call." : " Just check."}`;
  } else if (bluffBet && t.street === "river" && verdict !== "good" && !aggressive(bestType)) {
    tip = riverBluffTip(t, myOpt!) ?? "On the river there are no cards to come, so a bet can't be a semi-bluff. It only works if they fold, so make sure they will.";
  }

  let maths = mathsLine(t, tookLabel, best, ctx);
  if (verdict !== "good" && bestOpt && myOpt && bestOpt !== myOpt && aggressive(bestType) && aggressive(tookType) && bestType === tookType) {
    const sized = sizingCoaching(t, myOpt, bestOpt);
    if (sized) ({ maths, tip } = sized);
  }

  const image = aggressive(tookType) || aggressive(bestType) ? imageLine(t) : undefined;
  return { headline: headlineFor(verdict, tookLabel, best, t), table, you, tip, image, maths, focus: preflop ? "hand" : "table" };
}

const n0 = (x: number) => Math.round(x).toLocaleString("en-GB");

/** "about 3 times in 7": finer than chance() for break-even points. */
/** "Uma", "Uma and Carlos", "Uma, Carlos and Vik". */
function listNames(names: string[], join = "and"): string {
  return names.length <= 1 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} ${join} ${names.at(-1)}`;
}

/** Your chance in each pot when someone is all-in for less. */
function potsSentence(pots: NonNullable<Thought["pots"]>): string {
  return pots
    .map((p, i) => {
      const what = i === 0 ? `The main pot (${n0(p.amount)})` : `${pots.length > 2 ? `Side pot ${i}` : "The side pot"} (${n0(p.amount)})`;
      const vs = p.against.length > 1 ? `beating ${listNames(p.against)}` : `only beating ${p.against[0]}`;
      return `${what} needs ${vs}: you'd do that ${chance(p.equity)}.`;
    })
    .join(" ");
}

function times(p: number): string {
  if (p <= 0.02) return "almost never";
  if (p >= 0.97) return "almost every time";
  for (const d of [2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    const k = Math.round(p * d);
    if (k > 0 && k < d && Math.abs(k / d - p) < 0.025) return k === 1 ? `about 1 time in ${d}` : `about ${k} times in ${d}`;
  }
  return chance(p);
}

/**
 * The numbers behind the verdict in plain words: what a call costs and what
 * it needs, or what a bet risks, what it needs, and how often it gets that.
 */
function mathsLine(t: Thought, tookLabel: string, best: string, ctx: PlanContext): string | undefined {
  const c = t.context;
  if (!c) return undefined;
  const live = t.reads.filter((r) => r.steps.length).length || t.reads.length;
  const named = t.reads.find((r) => r.steps.length) ?? t.reads[0];
  const against = live > 1 ? `against the hands those ${live} players are likely to have` : `against the hands ${named?.name ?? "they"} is likely to have`.replace("they is", "they are");
  const eq = t.equity ?? 0;
  const parts: string[] = [];
  const optLine = (label: string, mine: boolean): string | undefined => {
    const o = t.options.find((x) => x.label === label);
    if (!o) return undefined;
    const type = o.action.type;
    if (type === "call") {
      const need = t.requiredEquity ?? t.potOdds ?? 0;
      if (t.pots && t.pots.length > 1) {
        const total = t.pots.reduce((a, p) => a + p.amount, 0);
        const back = t.pots.reduce((a, p) => a + p.equity * p.amount, 0);
        const cmp = Math.abs(back - c.callAmount) < c.callAmount * 0.05 ? "about the same as" : back > c.callAmount ? "more than" : "less than";
        return `Calling ${n0(c.callAmount)} plays for ${t.pots.length} pots worth ${n0(total)}. On average you'd win back about ${n0(back)}, ${cmp} the ${n0(c.callAmount)} it costs.`;
      }
      return `Calling ${n0(c.callAmount)} to win ${n0(c.pot)} needs you to win ${times(need)}. You'd win ${chance(eq)} ${against}.`;
    }
    if (type === "check") {
      return `Checking costs nothing, and you'd win ${chance(eq)} at a showdown${t.street === "river" ? "" : " if nobody bets"}.`;
    }
    if (type === "bet" || type === "raise") {
      const X = o.action.to - c.heroCommittedStreet;
      const breakEven = X / (c.pot + X);
      const folds = o.foldEquity ?? 0;
      const called = o.equityWhenCalled ?? 0;
      const verb = type === "bet" ? "Betting" : "Raising";
      const allInNames = t.reads.filter((r) => r.allIn).map((r) => r.name);
      const others = t.reads.filter((r) => !r.allIn).map((r) => r.name);
      if (o.isolation && allInNames.length && others.length) {
        // Someone is all-in: they can't fold, so the raise can only push the others out.
        const iso = o.isolation;
        const all = allInNames.length > 1;
        const them = others.length > 1 ? `${listNames(others)} all fold` : `${others[0]} folds`;
        return `${listNames(allInNames)} ${all ? "are" : "is"} all-in and can't fold, so ${verb.toLowerCase()} ${n0(X)} can only push ${listNames(others, "or")} out. ` +
          `If ${them} (${chance(iso.foldChance)}), you'd win ${chance(iso.equityAlone)} against ${listNames(allInNames)} alone. ` +
          `If not, you'd win ${chance(called)}.`;
      }
      const winWhenCalled = called < 0.02 ? "you'd almost never win" : `you'd win only ${chance(called)}`;
      if (o.betterFoldRate !== undefined && hasMadeHand(t.myHand) && !STRONG_MADE.test(t.myHand) && called < 0.5) {
        // A medium hand betting the river: the hands you beat fold (you'd have
        // won anyway), so the bet only pays if hands that beat you fold often enough.
        const need = times(breakEven);
        const rate = o.betterFoldRate;
        const mostlyWorse = (o.foldsWorse ?? 0) > (o.foldsBetter ?? 0);
        return `${verb} ${n0(X)} to win ${n0(c.pot)}: ${mostlyWorse ? "most of the hands that fold are ones you already beat" : "some of the hands that fold are ones you already beat"}, and you'd have won those by checking. ` +
          `The bet pays only if their better hands fold: it needs a better hand to fold ${need}, and they'd fold one ${times(rate)}. When they call, ${winWhenCalled}.`;
      }
      if (called < 0.5 && hasMadeHand(t.myHand) && !(eq >= 0.35 && called < eq - 0.12)) {
        // A made hand isn't bluffing: it's a value bet that only gets called by better.
        return `${verb} ${n0(X)}: they'd fold ${chance(folds)}, and when they call ${winWhenCalled}. The hands that call ${type === "raise" ? "a raise" : "a bet"} here mostly beat ${handShort(t.myHand).toLowerCase()}.`;
      }
      if (called < 0.5) {
        const each = (o.foldBy ?? []).map((f, j) => ({ f, name: t.reads[j]?.name })).filter((x) => x.name && x.f > 0);
        if (live >= 2 && each.length >= 2) {
          // Bluffing several players: each may fold often, but all of them have to.
          const perPlayer = listNames(each.map((x) => `${x.name} would fold ${times(x.f)}`));
          const allOf = each.length === 2 ? "both" : `all ${each.length}`;
          return `${verb} ${n0(X)} to win ${n0(c.pot)} needs them to fold ${times(breakEven)}. ${cap(perPlayer)}, but ${allOf} of them have to fold, and that happens only ${times(folds)}. When someone calls, ${winWhenCalled}.`;
        }
        const both = live === 2 ? " (both of them have to fold)" : live > 2 ? ` (all ${live} of them have to fold)` : "";
        return `${verb} ${n0(X)} to win ${n0(c.pot)} needs them to fold ${times(breakEven)}${both}. They'd fold ${chance(folds)}, and when they call ${winWhenCalled}.`;
      }
      return `${verb} ${n0(X)}: they'd fold ${chance(folds)}, and when they call you'd win ${chance(called)}${mine ? "" : ", so they pay you more often than not"}.`;
    }
    if (type === "fold") return undefined;
    return undefined;
  };
  const mine = optLine(tookLabel, true);
  if (mine) parts.push(mine);
  const myOptEarly = t.options.find((x) => x.label === tookLabel);
  const isShowdownHand =
    !!myOptEarly && (myOptEarly.action.type === "bet" || myOptEarly.action.type === "raise") && !["bet", "raise", "all-in"].includes(typeOf(best)) &&
    eq >= 0.35 && (myOptEarly.equityWhenCalled ?? 0) < Math.min(SHOWDOWN_CALLED, eq - 0.12);
  if (best !== tookLabel && typeOf(best) !== typeOf(tookLabel) && !(isShowdownHand && typeOf(best) === "check")) {
    const alt = optLine(best, false);
    if (alt) parts.push(alt);
  }
  const myOpt = t.options.find((x) => x.label === tookLabel);
  // A hand that wins often at showdown but rarely when called: betting turns it into a bluff.
  if (isShowdownHand) {
    const hand = withArticle(plainHolding(t.myHand));
    parts.unshift(
      `${cap(hand)} wins ${chance(eq)} if you just show it down. Betting turns it into a bluff: the weaker hands you beat fold, and mostly better hands call.`,
    );
  }
  const bluffed = myOpt && (myOpt.action.type === "bet" || myOpt.action.type === "raise") && (myOpt.equityWhenCalled ?? 0) < 0.5;
  if (bluffed && ctx.followUp === "they-folded" && best !== tookLabel) {
    parts.push("It worked this time, but over many hands it costs chips.");
  }
  // A good check's numbers would only repeat the "your hand" line.
  if (parts.length === 1 && typeOf(tookLabel) === "check" && typeOf(best) === "check") return undefined;
  return parts.length ? parts.join(" ") : undefined;
}

/**
 * Same idea, different size: put both sizes side by side and say why the
 * better one wins. A bet for value is about how much the hands that call pay
 * you; a bluff is about how often they fold for the price.
 */
/**
 * A river bluff that didn't pay: say why "they look weak" wasn't enough.
 * Checks rule out big hands, not every hand; a big bet gives a weak pair a
 * good price; several players all have to fold; and an all-in that's
 * covered risks your whole stack.
 */
function riverBluffTip(t: Thought, o: OptionEval): string | undefined {
  const c = t.context;
  if (!c || (o.action.type !== "bet" && o.action.type !== "raise")) return undefined;
  const X = o.action.to - c.heroCommittedStreet;
  const live = t.reads.filter((r) => !r.allIn && r.steps.length);
  const allChecked = live.length > 0 && live.every((r) => /^Check/i.test(r.steps.at(-1)?.text ?? ""));
  const parts: string[] = [];
  if (allChecked) {
    const callNeed = X / (c.pot + 2 * X);
    parts.push(
      `${live.length > 1 ? "Their checks" : "A check"} said no big hand, not no hand: weak pairs and hands checked to keep the pot small still call. ` +
        `Calling ${n0(X)} to win ${n0(c.pot + X)} only needs them to be right ${times(callNeed)}.`,
    );
  }
  if (live.length > 1) parts.push(live.length === 2 ? "A bluff into two players needs both of them to fold." : `A bluff into ${live.length} players needs every one of them to fold.`);
  const allIn = c.heroStack !== undefined && X >= c.heroStack;
  if (allIn && (c.biggestOpponent ?? 0) >= c.heroStack! + c.heroCommittedStreet) {
    parts.push((t.riskFactor ?? 1) > 1 ? "And with your whole stack in, one call knocks you out of the tournament." : "And with your whole stack in, one call costs you all of it.");
  }
  if (!parts.length) return undefined;
  if ((t.equity ?? 0) > 0.05) parts.push("Checking still wins when they've missed too.");
  return parts.join(" ");
}

/**
 * Betting a showdown hand is "turning it into a bluff" only when a call
 * usually means you're beaten; above this, it's a thin value bet.
 */
const SHOWDOWN_CALLED = 0.45;

function sizingCoaching(t: Thought, mine: OptionEval, best: OptionEval): { maths: string; tip: string } | undefined {
  const c = t.context;
  if (!c) return undefined;
  const eq = t.equity ?? 0;
  const amount = (o: OptionEval) => ((o.action.type === "bet" || o.action.type === "raise") ? o.action.to : 0) - c.heroCommittedStreet;
  const a = amount(mine);
  const b = amount(best);
  if (a <= 0 || b <= 0 || a === b) return undefined;
  const bigger = b > a;
  const raise = mine.action.type === "raise";
  const ing = raise ? "Raising" : "Betting";
  const noun = raise ? "raise" : "bet";
  const fold = (o: OptionEval) => o.foldEquity ?? 0;
  const won = (o: OptionEval) => o.equityWhenCalled ?? 0;
  const line = (o: OptionEval, x: number) =>
    `${ing} ${n0(x)} (${raiseShare(x + c.heroCommittedStreet, c.heroCommittedStreet, c.callAmount, c.pot)}): they'd fold ${times(fold(o))}, and when they call you'd win ${times(won(o))}.`;
  const gain = best.ev - mine.ev;
  const avg = gain > 0 ? ` On average the ${n0(b)} ${noun} earns about ${n0(gain)} chips more each time you make it.` : "";
  const value = won(best) >= 0.5 || eq >= 0.5;
  // Ahead now but not when called: a protection bet. Its job is to make draws pay, not to get paid.
  const protection = value && won(best) < 0.5;

  let why: string;
  let tip: string;
  if (value && bigger) {
    const keepsWinning = won(best) >= 0.5;
    why = `Why bigger: you're ahead, so you want the hands that call to put in as much as possible. ` +
      (fold(best) > fold(mine) + 0.03
        ? `The bigger ${noun} scares off a few more hands, but `
        : "Barely any extra hands fold to the bigger size, so ") +
      (keepsWinning
        ? `the ones that still call pay ${n0(b)} instead of ${n0(a)}, and you'd still beat them ${times(won(best))}.`
        : `the extra folds and the bigger calls add up to more than the ${n0(a)} ${noun} wins.`);
    tip = "With a strong hand, bet as much as the hands you beat will still call. A small bet lets them stay in cheaply.";
    // Short stacks: once a decent bet is most of what's left, the rest is going in anyway.
    const behind = c.heroStack;
    if (behind !== undefined && behind > 0 && b >= behind && behind <= c.pot * 1.5) {
      why += ` With only ${n0(behind)} left and ${n0(c.pot)} in the pot, any decent bet commits you anyway, so all-in is simplest: it gets the most from the hands you beat and gives draws no free card.`;
      tip = "When what you have left is about the size of the pot, a strong hand just goes all-in. A smaller bet only gives them a cheaper look.";
    }
  } else if (value) {
    why = `Why smaller: the ${n0(a)} ${noun} is too big for the hands you beat. ` +
      (won(mine) < won(best) - 0.03
        ? `They fold, and the hands that still call beat you more often: you'd win ${times(won(mine))} against them instead of ${times(won(best))}.`
        : `They fold ${times(fold(mine))} instead of ${times(fold(best))}, so it wins the pot but loses the calls that would have paid you.`);
    tip = protection
      ? "Ahead but catchable? A smaller bet still makes their draws pay, and it costs you less when they turn out to be ahead."
      : "Size your bet for the hands you beat. If a big bet makes them fold, a smaller one gets paid.";
  } else {
    // A bluff: compare what each size needs with what it gets.
    const needs = (x: number) => x / (c.pot + x);
    const gets = (x: number, o: OptionEval) => `${n0(x)} needs them to fold ${times(needs(x))} and they'd fold ${times(fold(o))}`;
    why = `Why ${bigger ? "bigger" : "smaller"}: this ${noun} works mainly by making them fold, because when they call you usually lose. ` +
      `${cap(gets(a, mine))}; ${gets(b, best)}. ` +
      (bigger
        ? `The bigger ${noun} costs more, but the extra folds more than pay for it.`
        : `The bigger ${noun} gets more folds, but not enough to pay for the extra risk.`);
    tip = bigger
      ? "A bluff has to make them fold. If a small bet won't do it, bet enough that it does, or don't bluff."
      : "A bluff only has to work often enough. Use the smallest bet that still makes them fold.";
  }
  return { maths: `${line(mine, a)} ${line(best, b)} ${why}${avg}`, tip };
}

/**
 * Why betting or raising without the best hand works, matching what the table
 * line said: a draw (semi-bluff), a weak-looking opponent, or one who looks
 * strong but folds more often than their bet suggests.
 */
function aggressionTip(t: Thought, feel: Feel, didIt: boolean): string {
  // Someone is all-in: the raise is about getting everyone else out of the way.
  if (t.reads.some((r) => r.allIn) && t.reads.some((r) => !r.allIn))
    return didIt
      ? "When someone is all-in, a raise can push the other players out, so you play the all-in player alone with a good hand."
      : "When someone is all-in, a raise would have pushed the other players out, leaving you against the all-in player alone.";
  const draw = /draw/i.test(t.myHand) && t.street !== "river";
  if (draw)
    return didIt
      ? "Good semi-bluff: with a draw, a bet wins two ways. They may fold now, and if they call you can still hit."
      : "With a good draw, raising wins two ways: they may fold now, and if they call you can still hit your hand.";
  if (feel === "weak" || feel === "unsure" || feel === "chasing")
    return didIt ? "When they look weak, a bet can make them give up. Just don't overdo it." : "They looked unsure. A bet would often have made them give up.";
  return didIt
    ? "Even strong-looking players fold sometimes. This bet works because they give up often enough."
    : "A strong-looking bet doesn't always mean a strong hand. A raise makes them prove it, and they'd give up often enough.";
}

/** The coaching as one paragraph, for places that can only show text. */
export function coachingText(c: PlainCoaching): string {
  return [c.headline, c.table, c.image, c.you, c.maths, c.tip].filter(Boolean).map((x) => cap(x!)).join(" ");
}

/** How bet-happy the opponent is when checked to, in a few words. */
function betHabit(who: string, betChance: number): string {
  if (betChance >= 0.5) return `${who} bets a lot when checked to (${chance(betChance)})`;
  if (betChance >= 0.3) return `${who} bets ${chance(betChance)} when checked to`;
  return `${who} is careful and only bets ${chance(betChance)} when checked to`;
}

/** What happened after your check, said as an outcome, not as the reason the check was right. */
function outcome(ctx: PlanContext, who: string): string {
  if (ctx.followUp === "they-bet") return ` (This time ${who} did bet.)`;
  if (ctx.followUp === "they-checked") return ` (This time ${who} checked behind.)`;
  return "";
}

/** Traps, check-raises, check-calls and the checks that set them up. */
function planCoaching(t: Thought, verdict: PlainVerdict, tookLabel: string, best: string, ctx: PlanContext): PlainCoaching | null {
  if (!ctx.plan) return null;
  const who = ctx.opponent ?? "Your opponent";
  const eq = t.equity ?? 0;
  const holding = t.street === "preflop" ? handName(t.myHand) : withArticle(plainHolding(t.myHand));
  const good = verdict === "good" || verdict === "close";
  const betChance = t.trap?.betChance;
  const wet = drawHeavyBoard(t.context?.board ?? []);

  if (ctx.plan === "set-up-check-raise" && eq < 0.55) {
    return {
      headline: verdict === "good" ? "Fine check: it set up your check-raise bluff." : verdict === "close" ? "Close call: betting was about as good as checking to bluff-raise." : `You should have ${SHOULD[typeOf(best)] ?? "bet"}.`,
      table: `Checking makes you look weak, which invites ${who} to bet and gives you the chance to raise as a bluff.${outcome(ctx, who)}`,
      you: `You had ${holding}. You'd win ${chance(eq)} if it came to a showdown.`,
      tip: "Check-raise bluffs work best with hands that can still improve, like draws.",
    };
  }

  if (ctx.plan === "set-up-check-raise") {
    return {
      headline:
        verdict === "good" ? "Good trap: you checked to set up a check-raise."
        : verdict === "close" ? "Close call: betting was about as good as checking to raise."
        : `Risky trap: you should have ${SHOULD[typeOf(best)] ?? "bet"}.`,
      table: `${betChance !== undefined ? cap(betHabit(who, betChance)) : `${who} may bet`}, so checking gives them room to bluff or bet a worse hand, and you can raise.${outcome(ctx, who)}`,
      you: `You had ${holding}. You'd win ${chance(eq)}.`,
      tip: good
        ? "Checking a strong hand works best against players who like to bet. Let them bet, then raise."
        : "Only trap players who bet a lot. Against careful players, just bet your good hands.",
    };
  }

  if (ctx.plan === "check-raise") {
    const opt = t.options.find((o) => o.label === tookLabel);
    const value = (opt?.equityWhenCalled ?? 0) >= 0.5 || eq >= 0.55;
    const folds = opt?.foldEquity ?? 0;
    const headline = verdict === "good"
      ? `Good check-raise${value ? "" : " bluff"}.`
      : verdict === "close"
        ? typeOf(best) === "raise" ? `Good check-raise. ${best.replace(/^Raise to/, "Raising to")} was a touch better.` : `Close call: you could have ${SHOULD[typeOf(best)] ?? best.toLowerCase()} instead.`
        : typeOf(best) === "raise" ? `Right idea, wrong size: ${best.replace(/^Raise to/, "raising to")} was better.` : `This check-raise didn't pay. You should have ${SHOULD[typeOf(best)] ?? best.toLowerCase()}.`;
    const table = value
      ? `${who} bet into your check. Your raise leaves them feeling trapped: they're stuck with a hand they now have to pay to keep.`
      : `${who} bet into your check. Your raise says you've got a big hand, so they'll give up ${chance(folds)}.`;
    const you = `You had ${holding}. You'd win ${chance(eq)}${value ? "" : " if they keep going"}.`;
    let tip: string;
    if (verdict === "good" || verdict === "close") tip = value
      ? "Check-raising works best against players who bet a lot. Let them put chips in, then strike."
      : "A check-raise bluff works against players who bet a lot with weak hands. Don't try it on stubborn callers.";
    else if (typeOf(best) === "raise") tip = value
      ? "When you check-raise for value, make it big enough. The hands that bet into you can usually pay more."
      : "If you're going to bluff-raise, make it big enough to get folds.";
    else tip = value
      ? "A strong hand doesn't always need a raise. If only better hands will call, just call."
      : "Bluff check-raises need a player who folds. This one sticks around too often.";
    return { headline, table, you, tip };
  }

  if (ctx.plan === "check-call") {
    const raiseBetter = typeOf(best) === "raise" || typeOf(best) === "all-in";
    if (!good && !raiseBetter) return null; // e.g. it should have been a fold: the general card explains that
    const kept = t.barrelValue ?? 0;
    const headline =
      verdict === "good" ? "Good check-call: you kept their bluffs in."
      : verdict === "close" ? "Close call: check-calling and check-raising are about equal here."
      : "You should have check-raised.";
    const table = good
      ? `${who} bet into your check. Calling keeps the hands they'd fold to a raise in the pot, and some of them will bet again on the next card.`
      : wet
        ? `${who} bet into your check. This board has lots of straight and flush draws, so a call lets those hands see the next card cheaply, and the hands that bet here mostly call a raise anyway.`
        : (t.options.find((o) => o.label === best)?.foldEquity ?? 0) < 0.4
        ? `${who} bet into your check. Most of the hands that bet here are good enough to call a raise, so raising gets paid more than waiting.`
        : `${who} bet into your check. Some of their bets would fold to a raise, but the ones that call pay you more than waiting for them to bet again.`;
    const tip = good
      ? wet
        ? "Check-calling works against players who keep bluffing. On boards with lots of draws, though, lean towards raising."
        : "On a dry board, check-calling a strong hand keeps their bluffs in. Raise when the board gets dangerous or when they only bet real hands."
      : wet
        ? "On boards with lots of straight and flush draws, raise your strong hands. Don't give free cards."
        : "Check-calling works when they bluff a lot. When their bets are mostly real hands, raise and get paid.";
    const keptLine = kept > 0 && t.context ? ` Calling also keeps in the bluffs a raise would fold; some bet again on the next card, worth about ${n0(kept)} chips on average.` : "";
    return {
      headline,
      table,
      you: `You had ${holding}. You'd win ${chance(eq)}.`,
      tip,
      maths: (mathsLine(t, tookLabel, best, ctx) ?? "") + keptLine || undefined,
    };
  }

  // A check with a strong hand, hoping they bet.
  const habit = betChance !== undefined ? betHabit(who, betChance) : `${who} may bet`;
  const table = `${cap(habit)}, so checking gives them room to bluff or bet a worse hand into you.${outcome(ctx, who)}`;
  const headline = verdict === "good"
    ? "Good trap."
    : verdict === "close"
      ? "Close call: betting was about as good as trapping."
      : `You should have ${SHOULD[typeOf(best)] ?? "bet"}. This player won't bet for you often enough.`;
  const reply = t.trap?.bestReply;
  const tip = verdict === "good" || verdict === "close"
    ? reply === "check-raise"
      ? "Checking a strong hand works against players who like to bet. When they do, raising usually gets the most."
      : reply === "call"
        ? "Checking a strong hand works against players who like to bet. When they do, just call and let them keep betting."
        : "Checking a strong hand works against players who like to bet. Make sure you raise or call when they do."
    : "Against careful players, bet your strong hands yourself. They won't do it for you.";
  return { headline, table, you: `You had ${holding}. You'd win ${chance(eq)}.`, tip };
}
