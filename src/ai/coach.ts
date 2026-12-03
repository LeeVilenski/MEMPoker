/**
 * Coach: reviews your decisions after a hand.
 *
 * It replays the hand and, at each point where you acted, runs the same
 * analysis the bot uses, but from your seat. It only uses what you could
 * see at the time (your cards, the board, the betting), so it judges the
 * decision rather than the result. The opponent's actual cards are only
 * mentioned afterwards, if they were shown.
 */
import { prettyCard } from "@/engine/cards";
import { applyAction, publicView, startHand } from "@/engine/game";
import type { HandState, LogEntry, PlayerAction } from "@/engine/types";
import type { OpponentModel } from "./likelihood";
import { chance, comparedTo, handName, likelyHands, plainHolding, seatAdvice } from "./plain";
import { createRangeBot, SOLID_REG, type OptionEval, type Thought } from "./rangeBot";

export type Verdict = "good" | "close" | "small-mistake" | "mistake";

export const VERDICT_LABELS: Record<Verdict, string> = {
  good: "Good",
  close: "Close call",
  "small-mistake": "Small mistake",
  mistake: "Mistake",
};

export interface DecisionReview {
  logIndex: number;
  street: string;
  took: string;
  best: string;
  /** Estimated chips given up versus the best option. */
  evLoss: number;
  verdict: Verdict;
  note: string;
  /** The same advice in plain English, no jargon. */
  plain?: string;
  thought: Thought;
}

export interface HandReview {
  decisions: DecisionReview[];
  summary: string;
  /** Plain-English summary. */
  plainSummary?: string;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function sameAction(a: PlayerAction, b: PlayerAction): boolean {
  if (a.type !== b.type) return false;
  if ((a.type === "bet" || a.type === "raise") && (b.type === "bet" || b.type === "raise")) return a.to === b.to;
  return true;
}

function actionOf(e: Extract<LogEntry, { kind: "action" }>): PlayerAction {
  if (e.action === "bet" || e.action === "raise") return { type: e.action, to: e.to };
  return { type: e.action } as PlayerAction;
}

function verdictFor(lossBB: number): Verdict {
  if (lossBB <= 0.3) return "good";
  if (lossBB <= 1) return "close";
  if (lossBB <= 3) return "small-mistake";
  return "mistake";
}

function readText(t: Thought): string {
  const r = t.reads[0];
  if (!r) return "";
  const top = r.breakdown
    .filter((b) => b.share >= 0.15)
    .slice(0, 3)
    .map((b) => `${pct(b.share)} ${b.label}`)
    .join(", ");
  const others = t.reads.length > 1 ? ` (and ${t.reads.length - 1} other player${t.reads.length > 2 ? "s" : ""})` : "";
  return `${r.name}'s range${others} looked like ${top}.`;
}

function pushReview(t: Thought, took: PlayerAction, logIndex: number, allIn: boolean): DecisionReview {
  const { strength, width, position, bbs = 0 } = t.chart!;
  const rank = strength >= 0.5 ? `top ${Math.max(1, Math.round((1 - strength) * 100))}%` : `bottom ${Math.max(1, Math.round(strength * 100))}%`;
  const hand = `${t.myCards} (${t.myHand}, ${rank})`;
  const inRange = strength >= 1 - width;
  const pressure = (t.riskFactor ?? 1) > 1.1 ? ` Bubble pressure (factor ${(t.riskFactor ?? 1).toFixed(2)}) makes the range tighter than usual.` : "";
  const base = `With ${bbs.toFixed(1)} BB you're in push-or-fold territory: from ${position}, shove about ${pct(width)} of hands.${pressure}`;
  let verdict: Verdict = "good";
  let best = inRange ? "All-in" : "Fold";
  let note: string;
  if (took.type === "raise" && !allIn) {
    verdict = inRange ? "small-mistake" : "mistake";
    best = inRange ? "All-in" : "Fold";
    note = `${base} A smaller raise with ${hand} commits a big part of your stack and lets others re-shove on you. Just push${inRange ? "" : " or, here, fold"}.`;
  } else if (took.type === "raise") {
    if (inRange) note = `${base} ${hand} is a shove. Good.`;
    else if (strength >= 1 - width * 1.3) {
      verdict = "close";
      note = `${base} ${hand} is just outside that. A slightly loose shove, but not a big error.`;
    } else {
      verdict = "small-mistake";
      note = `${base} ${hand} is well outside that range; you'll get called by better too often.`;
    }
  } else if (took.type === "call") {
    verdict = "small-mistake";
    best = inRange ? "All-in" : "Fold";
    note = `${base} Limping this short wastes chips and gives up fold equity: push or fold.`;
  } else {
    if (!inRange) note = `${base} ${hand} isn't in it. Good fold.`;
    else if (strength >= 1 - width * 0.8) {
      verdict = "small-mistake";
      note = `${base} ${hand} is comfortably a shove. Folding it lets the blinds and antes eat your stack.`;
    } else {
      verdict = "close";
      note = `${base} ${hand} is a borderline shove; pushing is slightly better.`;
    }
  }
  return { logIndex, street: "preflop", took: allIn ? "All-in" : labelTook(took), best, evLoss: 0, verdict, note, thought: t };
}

function chartReview(t: Thought, took: PlayerAction, logIndex: number): DecisionReview {
  const { strength, width, position } = t.chart!;
  const rank = strength >= 0.5 ? `top ${Math.max(1, Math.round((1 - strength) * 100))}%` : `bottom ${Math.max(1, Math.round(strength * 100))}%`;
  const hand = `${t.myCards} (${t.myHand}, ${rank})`;
  const inRange = strength >= 1 - width;
  const bigBlindOption = took.type === "check" || (position === "BB" && width <= 0.15);
  let verdict: Verdict = "good";
  let best = took.type === "raise" ? "Raise" : took.type === "check" ? "Check" : took.type === "call" ? "Limp" : "Fold";
  let note: string;

  if (bigBlindOption) {
    if (took.type === "check" && strength >= 0.9) {
      verdict = "close";
      best = "Raise";
      note = `${hand} is strong enough to raise the limper(s) and build a pot in position-less spots like this.`;
    } else note = `Checking your option with ${hand} is fine.`;
  } else if (took.type === "raise") {
    if (inRange) note = `Standard open: from ${position} a solid range is about ${pct(width)} of hands, and ${hand} is in it.`;
    else if (strength >= 1 - width * 1.25) {
      verdict = "close";
      note = `${hand} is just outside a standard ${pct(width)} opening range from ${position}. Fine occasionally, but too many of these makes you easy to play against.`;
    } else {
      verdict = "small-mistake";
      best = "Fold";
      note = `Too loose: from ${position} a solid range is about ${pct(width)} of hands, and ${hand} is well outside it. Players behind will often have you dominated.`;
    }
  } else if (took.type === "call") {
    verdict = inRange ? "small-mistake" : "close";
    best = inRange ? "Raise" : "Fold";
    note = inRange
      ? `Limping with ${hand} gives up the initiative. Raising wins the blinds often and builds a pot when you're ahead.`
      : `Limping with ${hand} is loose; folding is usually better from ${position}.`;
  } else {
    if (!inRange) note = `Good fold: ${hand} is outside a ${pct(width)} opening range from ${position}.`;
    else if (strength >= 1 - width * 0.8) {
      verdict = "small-mistake";
      best = "Raise";
      note = `Too tight: ${hand} is comfortably inside a standard ${pct(width)} opening range from ${position}. Folding it gives away the blinds.`;
    } else {
      verdict = "close";
      best = "Raise";
      note = `${hand} is a borderline open from ${position} (range about ${pct(width)}). Folding is OK, raising slightly better.`;
    }
  }
  return { logIndex, street: "preflop", took: labelTook(took), best, evLoss: 0, verdict, note, thought: t };
}

function labelTook(a: PlayerAction): string {
  if (a.type === "bet") return `Bet ${a.to}`;
  if (a.type === "raise") return `Raise to ${a.to}`;
  return a.type[0].toUpperCase() + a.type.slice(1);
}

function evReview(t: Thought, took: PlayerAction, bb: number, logIndex: number, street: string): DecisionReview {
  const opts = t.options;
  const best = opts.reduce((a, b) => (b.ev > a.ev ? b : a));
  const mine = opts.find((o) => sameAction(o.action, took)) ?? best;
  const loss = Math.max(0, best.ev - mine.ev);
  const verdict = mine === best ? "good" : verdictFor(loss / bb);
  const eq = t.equity ?? 0;
  const lines: string[] = [readText(t)];
  lines.push(`With ${t.myCards} (${t.myHand}) you had about ${pct(eq)} equity.`);
  if (t.potOdds !== undefined) {
    if ((t.riskFactor ?? 1) > 1.05 && t.requiredEquity !== undefined)
      lines.push(
        `Pot odds alone say ${pct(t.potOdds)}, but with tournament pressure (bubble factor ${(t.riskFactor ?? 1).toFixed(2)}) you needed about ${pct(t.requiredEquity)}: losing chips here costs more prize equity than winning them gains.`,
      );
    else lines.push(`You needed ${pct(t.potOdds)} to call.`);
  }

  const isAggro = (o: OptionEval) => o.action.type === "bet" || o.action.type === "raise";
  // A bet is for value when you're usually ahead now or when called; otherwise it's a (semi-)bluff.
  const why = (o: OptionEval) =>
    isAggro(o)
      ? (o.equityWhenCalled ?? 0) >= 0.5 || eq >= 0.55
        ? `for value: you're ahead ${pct(o.equityWhenCalled ?? 0)} of the time when called`
        : `as a bluff/semi-bluff: they fold about ${pct(o.foldEquity ?? 0)} of the time`
      : "";

  if (verdict === "good" && mine !== best) {
    lines.push(`Fine: ${best.label} was about equal (within ${(loss / bb).toFixed(1)} BB).`);
  } else if (verdict === "good") {
    if (isAggro(mine)) lines.push(`${mine.label} works ${why(mine)}.`);
    else if (mine.action.type === "fold") lines.push("Folding was right: the price wasn't good enough against that range.");
    else if (mine.action.type === "call") lines.push("Calling was right: the price was good enough.");
    else lines.push("Checking was right here.");
  } else {
    if (isAggro(best) && isAggro(mine)) lines.push(`Betting was right, but ${best.label} was a better size than ${mine.label}.`);
    else if (isAggro(best)) lines.push(`${best.label} was better, ${why(best)}.`);
    else if (best.action.type === "fold")
      lines.push(
        isAggro(mine)
          ? `Folding was better: they don't fold often enough, and when they continue you're only ${pct(mine.equityWhenCalled ?? 0)}.`
          : `Folding was better: against that range you didn't have the equity ${(t.riskFactor ?? 1) > 1.05 ? "the price and tournament pressure needed" : "the price needed"}.`,
      );
    else if (best.action.type === "call")
      lines.push(
        mine.action.type === "fold"
          ? `Calling was better: ${pct(eq)} equity beats the ${pct(t.potOdds ?? 0)} you needed.`
          : `Calling was better than raising: when they continue you're only ${pct(mine.equityWhenCalled ?? 0)}.`,
      );
    else if (best.action.type === "check")
      lines.push(
        `Checking was better: they fold just ${pct(mine.foldEquity ?? 0)} and you're ${pct(mine.equityWhenCalled ?? 0)} when called.`,
      );
    lines.push(`Estimated cost: about ${(loss / bb).toFixed(1)} big blinds.`);
  }
  return { logIndex, street, took: mine.label, best: best.label, evLoss: loss, verdict, note: lines.join(" "), thought: t };
}

/**
 * `models`: what's been learned about the other players (public info only),
 * so the coach reads a known maniac differently from a known rock.
 */
export function reviewHand(
  hand: HandState,
  heroId: string,
  models: Record<string, OpponentModel> = {},
  /** Your tournament pressure (bubble factor) for this hand; 1 in cash games. */
  riskFactor = 1,
): HandReview {
  const bb = hand.config.bigBlind;
  const coach = createRangeBot(SOLID_REG, `coach-${hand.config.handNumber}`, () => models);
  let s = startHand(hand.config, { deck: hand.initialDeck });
  const decisions: DecisionReview[] = [];

  hand.log.forEach((e, logIndex) => {
    if (e.kind !== "action" || s.isComplete) return;
    const took = actionOf(e);
    if (e.playerId === heroId) {
      const extra = took.type === "bet" || took.type === "raise" ? [took.to] : [];
      const { thought } = coach.decide(publicView(s, heroId), extra, riskFactor);
      const d =
        thought.kind === "chart"
          ? thought.chart?.mode === "push"
            ? pushReview(thought, took, logIndex, e.isAllIn)
            : chartReview(thought, took, logIndex)
          : evReview(thought, took, bb, logIndex, e.street);
      d.plain = plainNote(d, took, bb, e.isAllIn);
      decisions.push(d);
    }
    s = applyAction(s, took);
  });

  // Summary
  const net = hand.result?.net[heroId] ?? 0;
  const worst = decisions.filter((d) => d.verdict === "mistake" || d.verdict === "small-mistake").sort((a, b) => b.evLoss - a.evLoss)[0];
  const shown = hand.log.filter((e): e is Extract<LogEntry, { kind: "showdown" }> => e.kind === "showdown" && e.playerId !== heroId);
  const reveal = shown.map((e) => {
    const p = hand.players.find((x) => x.id === e.playerId)!;
    return `${p.name} had ${e.cards.map(prettyCard).join(" ")} (${e.description}).`;
  });

  let summary: string;
  if (!decisions.length) summary = "You didn't have a decision this hand.";
  else if (worst) {
    const lead = net < 0 ? "Where it went wrong" : net > 0 ? "You won this one, but" : "Room to improve";
    const where = worst.street === "preflop" ? "preflop" : `on the ${worst.street}`;
    const took = worst.street === "preflop" && worst.took === "Call" && worst.thought.kind === "chart" ? "limping" : worst.took;
    summary = worst.evLoss
      ? `${lead}: ${where}, ${worst.best} was better than ${took} (about ${(worst.evLoss / bb).toFixed(1)} BB).`
      : `${lead}: ${where}, ${worst.best} was better than ${took}.`;
  } else if (net < 0 && hand.result?.wentToShowdown) {
    summary = `You played this reasonably; their hand was just better. That's variance, not a mistake.`;
  } else if (net < 0) {
    summary = `No clear mistakes: folding when the price was wrong is part of winning poker.`;
  } else {
    summary = `Well played: no clear mistakes.`;
  }
  if (reveal.length) summary += ` ${reveal.join(" ")}`;
  return { decisions, summary, plainSummary: plainSummary(decisions, worst, net, !!hand.result?.wentToShowdown, reveal) };
}

// ---------------------------------------------------------------------------
// Plain English
// ---------------------------------------------------------------------------

const VERB_DONE: Record<string, string> = { fold: "folded", check: "checked", call: "called", bet: "bet", raise: "raised" };
const VERB_SHOULD: Record<string, string> = { fold: "fold", check: "check", call: "call", bet: "bet", raise: "raise" };

function bestType(label: string): string {
  if (label.startsWith("All-in")) return "all-in";
  return label.split(" ")[0].toLowerCase();
}

function classOfThought(t: Thought): string {
  return t.street === "preflop" ? t.myHand : "";
}

function plainNote(d: DecisionReview, took: PlayerAction, bb: number, wasAllIn: boolean): string {
  const t = d.thought;
  const out: string[] = [];
  const good = d.verdict === "good";
  const bt = bestType(d.best);

  // Preflop decisions in unopened pots: which hands to play from which seat.
  if (t.kind === "chart" && t.chart) {
    const hand = handName(classOfThought(t) || t.myHand);
    const Hand = hand.charAt(0).toUpperCase() + hand.slice(1);
    const seat = seatAdvice(t.chart.position);
    if (t.chart.mode === "push") {
      out.push(`You only had ${(t.chart.bbs ?? 0).toFixed(0)} big blinds left, so the choice is all-in or fold, nothing in between.`);
      if (took.type === "raise" && !wasAllIn) out.push(`A small raise uses up chips you can't spare and lets others go all-in over you. ${bt === "fold" ? "This hand was a fold." : "Go all-in instead."}`);
      else if (took.type === "raise") out.push(good ? `${Hand} is good enough to go all-in. Good.` : `${Hand} is too weak to go all-in from ${seat}. Fold it.`);
      else if (took.type === "fold") out.push(good ? `${Hand} isn't good enough. Good fold.` : `${Hand} is good enough to go all-in from ${seat}. Folding lets the blinds eat your stack.`);
      else out.push(`Don't just call. Go all-in or fold.`);
      if ((t.riskFactor ?? 1) > 1.1) out.push("Near the money, be a bit more careful than usual.");
      return out.join(" ");
    }
    if (took.type === "check") return good ? "You got to see the flop for free. Fine." : `${Hand} is strong enough to raise here rather than just check.`;
    if (took.type === "raise") return good ? `Good raise. ${Hand} is strong enough to play from ${seat}.` : `Too loose. From ${seat}, only play your better hands. ${Hand} isn't one, so fold it.`;
    if (took.type === "call")
      return `Avoid just calling the big blind (called "limping"). With ${hand} from ${seat}, ${bt === "raise" ? "raise instead: you'll often win the blinds straight away, and you take control of the hand" : "fold instead: it isn't strong enough from here"}.`;
    return good ? `Good fold. ${Hand} isn't strong enough from ${seat}.` : `Too tight. ${Hand} is a good hand from ${seat}: raise it.`;
  }

  // Explain the opponent model as an estimate based on their actions, never as
  // knowledge of their hidden cards.
  const read = t.reads.find((r) => r.steps.length) ?? t.reads[0];
  if (read) {
    const action = read.steps.at(-1)?.text;
    const position = read.position ? ` from ${seatAdvice(read.position, "me")}` : "";
    out.push(`${read.name}${position}${action ? ` (${action.toLowerCase()})` : ""} is estimated to have ${likelyHands(read.breakdown)}. This is a range of possible hands inferred from the betting, not a claim that we know their cards.`);
  } else {
    out.push("There isn't enough opponent action to build a useful range estimate, so treat the percentages below as rough.");
  }

  const eq = t.equity ?? 0;
  const yourHand = t.myHand ? plainHolding(t.myHand) : "your hand";
  const opponentLabel = t.reads.length > 1 ? "the opponents' estimated ranges" : read ? `${read.name}'s estimated range` : "the possible hands";
  out.push(`With ${t.street === "preflop" ? handName(t.myHand) : yourHand}, you'd win ${chance(eq)} against ${opponentLabel} if the hand were dealt out from here. This is not a comparison against every random hand.`);

  const ctx = t.context;
  const need = t.requiredEquity ?? t.potOdds;
  if (t.potOdds !== undefined && ctx && ctx.callAmount > 0) {
    const total = ctx.pot + ctx.callAmount;
    out.push(`The pot is ${ctx.pot.toLocaleString("en-GB")} and it costs ${ctx.callAmount.toLocaleString("en-GB")} to call. If you call, the pot would be ${total.toLocaleString("en-GB")}. So you're risking ${ctx.callAmount.toLocaleString("en-GB")} to win the ${ctx.pot.toLocaleString("en-GB")} already there: ${ctx.callAmount.toLocaleString("en-GB")} ÷ ${total.toLocaleString("en-GB")} = ${pct(t.potOdds)}. That's the break-even win rate before future betting. Chips you've already put in are part of the pot; they aren't an extra reason to call.`);
    if ((t.riskFactor ?? 1) > 1.05 && need !== undefined)
      out.push(`Tournament pressure raises the practical target to about ${pct(need)}, because losing chips can cost more than winning the same amount gains.`);
    else
      out.push(`You therefore need to win at least about ${pct(t.potOdds)} of the time for a call to break even. Our estimate is ${comparedTo(eq, t.potOdds)}.`);
  }

  const mine = t.options.find((o) => o.label === d.took);
  const bestOpt = t.options.find((o) => o.label === d.best);
  const chosenOpt = bestOpt ?? mine;
  const value = (chosenOpt?.equityWhenCalled ?? 0) >= 0.5 || eq >= 0.55;
  const fe = chosenOpt?.foldEquity ?? 0;
  const tt = took.type;

  const board = ctx?.board ?? [];
  const ranks = board.map((card) => card.startsWith("10") ? "T" : card[0]);
  const pairedRank = ranks.find((rank, i) => ranks.indexOf(rank) !== i);
  if (board.length >= 3 && pairedRank) {
    const label = pairedRank === "T" ? "tens" : pairedRank === "A" ? "aces" : pairedRank === "K" ? "kings" : pairedRank === "Q" ? "queens" : pairedRank === "J" ? "jacks" : pairedRank === "9" ? "nines" : pairedRank === "8" ? "eights" : pairedRank === "7" ? "sevens" : pairedRank === "6" ? "sixes" : pairedRank === "5" ? "fives" : pairedRank === "4" ? "fours" : pairedRank === "3" ? "threes" : "twos";
    const suits = new Set(board.map((card) => card.slice(-1))).size;
    const texture = suits === 3 ? "rainbow, so there is no flush draw yet" : suits === 2 ? "two-tone, so a flush draw is possible" : "monotone, so a flush is already possible";
    out.push(`The flop is ${board.join(", ")}: it is paired with ${label} and is ${texture}. The pair removes some combinations containing a ${pairedRank}, while many hands that raised before the flop will not have connected strongly. That doesn't prove ${read?.name ?? "the opponent"} missed; it is one reason a bluff may work when their estimated range also contains plenty of missed hands.`);
  }

  if (good) {
    if (d.best !== d.took) out.push("The alternatives are close in estimated value here; either choice is reasonable.");
    else if (tt === "call") out.push("Calling is reasonable because your estimated chance of winning is high enough for the price.");
    else if (tt === "fold") out.push("Folding is right: the price is not good enough against the estimated range.");
    else if (tt === "check") out.push("Checking keeps the pot smaller when betting is not clearly better.");
    else if (value) out.push("This is a value bet: the model expects you to be ahead often enough when called.");
    else out.push(`This is a bluff: the model estimates that the opponent(s) fold about ${chance(mine?.foldEquity ?? fe)} of the time. You are trying to win the pot now, not because Jack-high is likely to win at showdown.`);
  } else {
    if ((bt === "bet" || bt === "raise") && (tt === "bet" || tt === "raise")) {
      out.push(`Betting was right, but the recommended size is ${d.best}.`);
    } else if (bt === "fold") {
      out.push(tt === "call" ? "Folding was better: the estimated chance of winning does not justify the price." : "The opponent is not expected to fold often enough, and when called you are usually behind. Folding was better.");
    } else if (bt === "call") {
      out.push(tt === "fold" ? "You should have called: your estimated chance of winning beats the price." : "Just call: raising mostly gets action from hands that are doing well against you.");
    } else if (bt === "check") {
      out.push("Checking was better: the bluff is not expected to make enough hands fold, and you are usually behind when called.");
    } else if (bt === "bet" || bt === "raise" || bt === "all-in") {
      if (value) out.push("You should bet for value: the model expects worse hands to continue often enough.");
      else out.push(`You should bluff: the model estimates the opponent(s) fold about ${chance(fe)} of the time, which makes taking the pot immediately worthwhile.`);
    }
    if (chosenOpt?.action.type === "bet" || chosenOpt?.action.type === "raise") {
      const amount = Math.max(0, chosenOpt.action.to - (ctx?.heroCommittedStreet ?? 0));
      const fraction = ctx && ctx.pot > 0 ? amount / ctx.pot : undefined;
      if (amount > 0) out.push(`Recommended size: ${amount.toLocaleString("en-GB")} chips${fraction !== undefined ? ` (about ${Math.round(fraction * 100)}% of the ${ctx!.pot.toLocaleString("en-GB")} pot)` : ""}.`);
    }
    if (d.evLoss >= bb) out.push(`Estimated cost: about ${(d.evLoss / bb).toFixed(1)} big blinds over many similar decisions.`);
  }

  // When recommending a bluff, make the suggested size explicit even if the
  // chosen action was a check/fold. This is a teaching recommendation, not a
  // guarantee that the opponent will fold.
  if ((bt === "bet" || bt === "raise") && chosenOpt && (chosenOpt.action.type === "bet" || chosenOpt.action.type === "raise")) {
    const amount = Math.max(0, chosenOpt.action.to - (ctx?.heroCommittedStreet ?? 0));
    const fraction = ctx && ctx.pot > 0 ? amount / ctx.pot : undefined;
    if (amount > 0 && !out.some((line) => line.startsWith("Recommended size:")))
      out.push(`Suggested bet: ${amount.toLocaleString("en-GB")} chips${fraction !== undefined ? ` (about ${Math.round(fraction * 100)}% of the pot)` : ""}.`);
  }
  return out.join(" ");
}

function plainSummary(
  decisions: DecisionReview[],
  worst: DecisionReview | undefined,
  net: number,
  showdown: boolean,
  reveal: string[],
): string {
  let s: string;
  if (!decisions.length) s = "You didn't have a decision this hand.";
  else if (worst) {
    const where = worst.street === "preflop" ? "before the flop" : `on the ${worst.street}`;
    const tookType = worst.thought.kind === "chart" && worst.took === "Call" ? "limp" : bestType(worst.took);
    const done = tookType === "limp" ? "just called the big blind" : tookType === "all-in" ? "went all-in" : VERB_DONE[tookType] ?? tookType;
    const bt = bestType(worst.best);
    const should = bt === "all-in" ? "go all-in" : VERB_SHOULD[bt] ?? bt;
    const lead = net < 0 ? "The key moment" : net > 0 ? "You won, but watch this" : "One thing to improve";
    s = `${lead}: ${where} you ${done}, but you should have ${should === "bet" ? "bet" : should === "check" ? "checked" : should === "fold" ? "folded" : should === "call" ? "called" : should === "raise" ? "raised" : "gone all-in"}.`;
  } else if (net < 0 && showdown) s = "You played this fine. They just had a better hand: that's luck, not a mistake.";
  else if (net < 0) s = "No mistakes. Folding when it isn't worth continuing is part of winning poker.";
  else s = "Well played.";
  if (reveal.length) s += ` ${reveal.join(" ")}`;
  return s;
}
