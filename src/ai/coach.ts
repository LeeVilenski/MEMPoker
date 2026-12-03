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
  const good = d.verdict === "good";
  const bt = bestType(d.best);

  // Preflop chart decisions need a different explanation from postflop EV decisions.
  if (t.kind === "chart" && t.chart) {
    const hand = handName(classOfThought(t) || t.myHand);
    const Hand = hand.charAt(0).toUpperCase() + hand.slice(1);
    const seat = seatAdvice(t.chart.position);

    if (t.chart.mode === "push") {
      const stack = (t.chart.bbs ?? 0).toFixed(0);
      if (took.type === "raise" && !wasAllIn) {
        return `With only ${stack} big blinds, this is an all-in-or-fold spot. ${bt === "fold" ? "Your hand wasn't strong enough to continue." : "Go all-in rather than making a smaller raise."}`;
      }
      if (took.type === "raise") {
        return good
          ? `${Hand} is strong enough to go all-in from ${seat}. Good shove.`
          : `${Hand} is too weak to shove from ${seat}. Fold instead.`;
      }
      if (took.type === "fold") {
        return good
          ? `${Hand} isn't strong enough to shove from ${seat}. Good fold.`
          : `${Hand} is strong enough to go all-in from ${seat}; folding gives up a profitable chance to build your stack.`;
      }
      return `With only ${stack} big blinds, choose between going all-in and folding. Calling isn't a good option here.`;
    }

    if (took.type === "check") {
      return good
        ? "You got to see the flop for free. Checking is fine."
        : `${Hand} is strong enough to raise here rather than give the limpers a free flop.`;
    }
    if (took.type === "raise") {
      return good
        ? `${Hand} is a good hand to raise from ${seat}.`
        : `${Hand} is too weak to open from ${seat}. Fold it and wait for a better spot.`;
    }
    if (took.type === "call") {
      return bt === "raise"
        ? `${Hand} is worth raising from ${seat}. Just calling gives up the chance to win the blinds and take the initiative.`
        : `${Hand} isn't strong enough to play from ${seat}. Fold rather than just calling the big blind.`;
    }
    return good
      ? `${Hand} is too weak to open from ${seat}. Good fold.`
      : `${Hand} is strong enough to raise from ${seat}. Folding is too cautious.`;
  }

  // Keep the opponent read short: it is an estimate, not a claim to know their cards.
  const read = t.reads.find((r) => r.steps.length) ?? t.reads[0];
  const readText = read
    ? `${read.steps.at(-1)?.text ? `${read.name} ${read.steps.at(-1)!.text.toLowerCase()}, so the model puts them` : `The model puts ${read.name}`} mostly on ${likelyHands(read.breakdown)}.`
    : "There isn't enough betting information for a useful read on the opponent.";

  const eq = t.equity ?? 0;
  const yourHand = t.street === "preflop" ? handName(t.myHand) : plainHolding(t.myHand);
  const equityText = `With ${yourHand}, you're estimated to win ${chance(eq)} against that range.`;

  const mine = t.options.find((o) => o.label === d.took);
  const bestOpt = t.options.find((o) => o.label === d.best);
  const recommended = bestOpt ?? mine;
  const chosen = mine ?? recommended;
  const valueBet = (recommended?.equityWhenCalled ?? 0) >= 0.5 || eq >= 0.55;
  const foldEquity = recommended?.foldEquity ?? 0;
  const action = took.type;

  let decision: string;
  if (good) {
    if (d.best !== d.took) {
      decision = `${d.took} was also reasonable; the alternatives are very close in value.`;
    } else if (action === "fold") {
      decision = "Folding was right: continuing would cost too much against that range.";
    } else if (action === "call") {
      decision = t.potOdds !== undefined && eq >= t.potOdds
        ? `Calling was right: your estimated ${chance(eq)} chance to win is enough for the price.`
        : "Calling was the best option available.";
    } else if (action === "check") {
      decision = "Checking was right; betting wasn't expected to make enough better hands fold.";
    } else if (valueBet) {
      decision = "Good value bet: worse hands are expected to call often enough.";
    } else {
      decision = `Good bluff: the model expects them to fold about ${chance(chosen?.foldEquity ?? foldEquity)} of the time.`;
    }
  } else if (bt === "check") {
    decision = `Checking was better. Your bet was unlikely to make enough hands fold, and you're usually behind when called.`;
  } else if (bt === "fold") {
    decision = action === "call"
      ? "Folding was better: you aren't expected to win often enough to justify the call."
      : "Folding was better. The opponent is unlikely to fold, and you're usually behind when called.";
  } else if (bt === "call") {
    decision = action === "fold"
      ? `Calling was better: your estimated ${chance(eq)} chance to win was enough for the price.`
      : "Calling was better than raising; a raise mostly gets action from stronger hands.";
  } else if (bt === "bet" || bt === "raise" || bt === "all-in") {
    if (action === "bet" || action === "raise") {
      decision = `The idea to bet was right, but ${d.best} was a better size.`;
    } else if (valueBet) {
      decision = `You should bet for value: worse hands are expected to call often enough.`;
    } else {
      decision = `You should bluff: the model expects them to fold about ${chance(foldEquity)} of the time.`;
    }
  } else {
    decision = `${d.best} was the better choice here.`;
  }

  const parts = [readText, equityText, decision];
  if (d.evLoss >= bb) parts.push(`Estimated cost: ${(d.evLoss / bb).toFixed(1)} big blinds.`);
  return parts.join(" ");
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
