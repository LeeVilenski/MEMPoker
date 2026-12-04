/**
 * Why make this play? Every option the coach compares gets a purpose
 * (value bet, bluff, semi-bluff, continuation bet, protection, pot control,
 * trap, a call at a good price, or a fold) and one plain sentence saying why.
 *
 * Built from numbers the bot already works out for each option, so the label
 * always agrees with the verdict.
 */
import type { LogEntry } from "@/engine/types";
import { bluffNeeds, callNeeds, outsChance, potShare, timesIn } from "./plain";
import type { OptionEval, Thought } from "./rangeBot";

export type Purpose =
  | "value"
  | "protection"
  | "semi-bluff"
  | "c-bet"
  | "bluff"
  | "trap"
  | "pot-control"
  | "free-card"
  | "give-up"
  | "good-price"
  | "bad-price"
  | "fold";

export const PURPOSE_LABELS: Record<Purpose, string> = {
  value: "Value bet",
  protection: "Protection bet",
  "semi-bluff": "Semi-bluff",
  "c-bet": "Continuation bet",
  bluff: "Bluff",
  trap: "Trap",
  "pot-control": "Pot control",
  "free-card": "Check: see a free card",
  "give-up": "Check and give up",
  "good-price": "Call: the price is right",
  "bad-price": "Call: the price is too high",
  fold: "Fold",
};

/** The one-line idea behind each purpose. */
export const PURPOSE_IDEA: Record<Purpose, string> = {
  value: "Bet because worse hands will call.",
  protection: "Bet because you're ahead now, but plenty of their hands can catch up if they see another card for free.",
  "semi-bluff": "Bet because you win two ways: they fold now, or you hit your draw.",
  "c-bet": "You raised before the flop, so they expect a strong hand. Betting again keeps telling that story.",
  bluff: "Bet because better hands will fold.",
  trap: "Let them bet for you: a check looks weak, so they bet hands they'd fold to your bet.",
  "pot-control": "Your hand is good enough to show down, but if you bet, mostly better hands call.",
  "free-card": "You're probably behind, so a bet mostly gets called by better hands. But you can still win, so take the next card for free.",
  "give-up": "You're probably behind and few cards help you, and a bet is unlikely to make them fold. Check, and let it go if they bet big.",
  "good-price": "Call because you win often enough for the price.",
  "bad-price": "Calling costs more than it wins back on average.",
  fold: "Fold because you don't win often enough for the price.",
};

export interface PurposeInput {
  action: "fold" | "check" | "call" | "bet" | "raise";
  street: "preflop" | "flop" | "turn" | "river";
  /** How often you win against everyone if the hand plays out. */
  equity: number;
  /** For bets: how often you win when called. */
  equityWhenCalled?: number;
  /** For bets: how often everyone folds. */
  foldEquity?: number;
  /** Chips you put in with this action (the call, or the bet/raise beyond what you'd already put in). */
  amount?: number;
  /** Chips in the middle before this action. */
  pot?: number;
  /** You hold a pair or better that uses your own cards. */
  madeHand?: boolean;
  /** Next cards that give you the lead (from handVsRange.yourOuts), when you're behind. */
  outs?: number;
  /** You made the last raise before the flop. */
  preflopAggressor?: boolean;
  /** Your bet is the first bet on this street. */
  firstBet?: boolean;
  /** When you check: how often they bet into you. */
  betIntoCheck?: number;
  /** Share of their range you beat now that can catch up next card (handVsRange.catchUp.share). */
  catchUpShare?: number;
  /** Players still in the hand besides you. */
  opponents?: number;
  /** This is the coach's pick (so a fold or call that disagrees with the raw odds needs explaining). */
  best?: boolean;
  /** You act first after the flop. */
  outOfPosition?: boolean;
}

export interface PurposeResult {
  purpose: Purpose;
  label: string;
  /** The idea, plus the numbers that make it true here. */
  reason: string;
  /** A flop bet after raising first before the flop: a continuation bet, whatever else it is. */
  isCbet: boolean;
}

/** A draw worth semi-bluffing: about an open-ended straight draw or better. */
const SEMI_BLUFF_OUTS = 7;

export function classifyPurpose(x: PurposeInput): PurposeResult {
  const aggressive = x.action === "bet" || x.action === "raise";
  const isCbet = x.action === "bet" && x.street === "flop" && !!x.preflopAggressor && x.firstBet !== false;
  const whenCalled = x.equityWhenCalled ?? x.equity;
  const priced = x.amount !== undefined && x.pot !== undefined && x.pot > 0;
  const sizeText = priced ? ` A bet of ${potShare(x.amount!, x.pot!)}` : "";
  const folds = x.foldEquity !== undefined ? ` They fold about ${timesIn(x.foldEquity)}.` : "";
  let purpose: Purpose;
  let detail = "";

  let reasonOverride: string | undefined;
  if (x.action === "fold") {
    purpose = "fold";
    const need = priced ? callNeeds(x.amount!, x.pot!) : undefined;
    if (need !== undefined && x.best && x.equity >= need && x.street !== "river") {
      // The raw chance clears the price, but that chance assumes every card comes out for free.
      reasonOverride =
        `On paper you win about ${timesIn(x.equity)} and need ${timesIn(need)}, but that's if every card came out with no more betting. ` +
        `It rarely does: ${x.outOfPosition ? "you act first on every later street, " : ""}more bets are coming, and a hand like this often has to fold before the end or pay more to get there. ` +
        "So it wins less often than the raw chance says, and the call doesn't pay.";
    } else if (need !== undefined) detail = ` You'd need to win ${timesIn(need)} and you win about ${timesIn(x.equity)}.`;
  } else if (x.action === "call") {
    const need = priced ? callNeeds(x.amount!, x.pot!) : undefined;
    purpose = need === undefined || x.equity >= need || x.best ? "good-price" : "bad-price";
    if (need !== undefined && x.best && x.equity < need && x.street !== "river")
      reasonOverride =
        `On paper you win about ${timesIn(x.equity)} and need ${timesIn(need)}, but when you hit you can win more on later streets, and they sometimes give up. ` +
        "That extra makes the call worth it.";
    else if (need !== undefined) detail = ` You need to win ${timesIn(need)} and you win about ${timesIn(x.equity)}.`;
  } else if (x.action === "check") {
    if (x.equity >= 0.65 && x.madeHand !== false) {
      // Checking a strong hand is a trap whether or not it's the best play: say how likely they are to bite.
      purpose = "trap";
      if (x.betIntoCheck !== undefined)
        detail = x.betIntoCheck >= 0.35
          ? ` They bet into a check about ${timesIn(x.betIntoCheck)}.`
          : ` But they only bet into a check about ${timesIn(x.betIntoCheck)}, so often nobody bets and you win less.`;
    } else if (x.madeHand && x.equity >= 0.35) purpose = "pot-control";
    else if (x.street !== "river" && (x.equity >= 0.25 || (x.outs ?? 0) >= 4)) {
      purpose = "free-card";
      if ((x.opponents ?? 1) >= 2) detail = ` With ${x.opponents} players in, a bet has to get past all of them.`;
      if ((x.outs ?? 0) >= 2) detail += ` ${x.outs} cards would put you ahead.`;
    } else purpose = "give-up";
  } else if (whenCalled >= 0.5) {
    purpose = "value";
    detail = ` When they call you still win about ${timesIn(whenCalled)}.`;
    if (x.street !== "river" && (x.catchUpShare ?? 0) >= 0.2) detail += " It also makes their draws pay to see the next card.";
  } else if (aggressive && x.madeHand && whenCalled >= 0.3 && x.equity >= 0.3) {
    // A good made hand that's only sometimes ahead when called: still a value bet, a thin one.
    purpose = "value";
    detail = ` It's a thin one: when they call you win about ${timesIn(whenCalled)}, but worse hands pay you and some better ones fold.`;
  } else if (x.equity >= 0.5 && x.street !== "river") {
    purpose = "protection";
    if (x.catchUpShare !== undefined) detail = ` About ${timesIn(x.catchUpShare)} of their hands can still catch up.`;
  } else if (x.street !== "river" && (x.outs ?? 0) >= SEMI_BLUFF_OUTS) {
    purpose = "semi-bluff";
    const c = outsChance(x.outs!, x.street === "flop" ? 3 : 4);
    detail = ` You have ${x.outs} outs: about ${timesIn(c.next)} on the next card.${folds}`;
  } else if (isCbet) {
    purpose = "c-bet";
    detail = priced ? `${sizeText} only has to work ${timesIn(bluffNeeds(x.amount!, x.pot!))}.${folds}` : folds;
  } else {
    purpose = "bluff";
    detail = priced ? `${sizeText} has to work ${timesIn(bluffNeeds(x.amount!, x.pot!))}.${folds}` : folds;
  }

  // A flop bet after raising first is a c-bet whatever its reason; say so once.
  const cbetNote = isCbet && purpose !== "c-bet" && aggressive ? " It's also a continuation bet: your raise before the flop already told a strong story." : "";
  return { purpose, label: PURPOSE_LABELS[purpose], reason: reasonOverride ?? `${PURPOSE_IDEA[purpose]}${detail}${cbetNote}`, isCbet };
}

/** Did this player make the last raise before the flop? */
export function isPreflopAggressor(log: LogEntry[], playerId: string): boolean {
  let last: string | undefined;
  for (const e of log) {
    if (e.kind !== "action" || e.street !== "preflop") continue;
    if (e.action === "raise" || e.action === "bet") last = e.playerId;
  }
  return last === playerId;
}

/** Has anyone bet on this street yet? (The log as it was at the decision.) */
export function streetHasBet(log: LogEntry[], street: string): boolean {
  return log.some((e) => e.kind === "action" && e.street === street && (e.action === "bet" || e.action === "raise"));
}

const MADE = /^(Pair|Two Pair|Three of a Kind|Straight|Flush|Full House|Four of a Kind)/i;

/** Build the classifier's input from the coach's view of one option. */
export function purposeInput(
  t: Thought,
  o: OptionEval,
  extra: Pick<PurposeInput, "outs" | "preflopAggressor" | "firstBet" | "catchUpShare" | "opponents" | "best"> = {},
): PurposeInput {
  const c = t.context;
  const type = o.action.type;
  const amount =
    type === "call" ? c?.callAmount : type === "bet" || type === "raise" ? (c ? o.action.to - c.heroCommittedStreet : undefined) : undefined;
  return {
    action: type,
    street: t.street as PurposeInput["street"],
    equity: t.equity ?? 0,
    equityWhenCalled: o.equityWhenCalled,
    foldEquity: o.foldEquity,
    amount,
    pot: c?.pot,
    // "board pair only" and "no pair" aren't your own hand.
    madeHand: MADE.test(t.myHand),
    outOfPosition: !t.inPosition,
    betIntoCheck: type === "check" ? t.trap?.betChance : undefined,
    ...extra,
  };
}
