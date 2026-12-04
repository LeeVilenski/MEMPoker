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
import { cardToInt } from "@/engine/fastEval";
import { applyAction, publicView, startHand } from "@/engine/game";
import type { HandState, LogEntry, PlayerAction, PublicHandState } from "@/engine/types";
import type { OpponentModel } from "./likelihood";
import { coachingText, isSuitedAce, plainCoaching, sizeDirection, type PlainCoaching } from "./plainCoach";
import { createRangeBot, SOLID_REG, type OptionEval, type Thought } from "./rangeBot";
import { rangeStories, preflopSummary, type RangeStory } from "./rangeStory";
import { readRanges } from "./reader";
import { describeCards, handVsRange, someoneBeatsYou, type HandVsRange } from "./handVsRange";
import { classifyPurpose, isPreflopAggressor, purposeInput, streetHasBet, type PurposeResult } from "./betPurpose";
import { conceptOf, type Concept } from "./lessons";

export type Verdict = "good" | "close" | "small-mistake" | "mistake";

export const VERDICT_LABELS: Record<Verdict, string> = {
  good: "Good",
  close: "Close call",
  "small-mistake": "Small mistake",
  mistake: "Mistake",
};

/** How your hand stacked up against each player still in, from what you could see. */
export interface StrengthReport {
  opponents: {
    name: string;
    position: string;
    /** After the flop: their likely hands split into beats you / you beat. */
    vs?: HandVsRange;
    /** Before the flop: the hands their betting points to, e.g. "from AA down to hands like 77, AJs, KQo". */
    preflop?: string;
  }[];
  /** After the flop, when you're likely behind: the next cards that put you ahead, in words ("any Ace or King"). */
  helps?: { cards: number[]; text: string };
  /** Two or more opponents after the flop: the chance at least one beats you right now. */
  someoneBeatsYou?: number;
  /** The opponent whose betting mattered most (the coach card talks about them). */
  key?: string;
}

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
  /** Plain advice split into short parts for display. */
  coaching?: PlainCoaching;
  /**
   * A plan this decision was part of: a check with a strong hand hoping they
   * bet ("trap"), the check before a check-raise, the check-raise itself, or
   * the call after a trap check ("check-call").
   */
  plan?: "trap" | "set-up-check-raise" | "check-raise" | "check-call";
  /** After you checked: did the opponent bet into you or check behind? */
  followUp?: "they-bet" | "they-checked" | "they-folded" | "they-called";
  /** Your hand against their likely hands, with examples. */
  strength?: StrengthReport;
  /** Why each play: the purpose of what you did and of the best option. */
  purpose?: { mine: PurposeResult; best: PurposeResult };
  /** The idea this decision was about (value bet, bluff, price of a call…), for lessons. */
  concept?: Concept;
  thought: Thought;
}

export interface HandReview {
  decisions: DecisionReview[];
  summary: string;
  /** Plain-English summary. */
  plainSummary?: string;
  /** Opponents' cards shown at showdown, one line each. */
  shown?: string[];
  /** What each player's actions said about their range, step by step (yours as the others read it). */
  ranges?: RangeStory[];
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

/** Each opponent's own range: they act differently, so one read can't stand for all. */
function readText(t: Thought): string {
  const acted = t.reads.filter((r) => r.steps.length);
  const waiting = t.reads.filter((r) => !r.steps.length).map((r) => r.name);
  const shown = acted.length ? acted : t.reads;
  const tail = acted.length && waiting.length ? ` Still to act: ${waiting.join(", ")}.` : "";
  return shown
    .map((r) => {
      const top = r.breakdown
        .filter((b) => b.share >= 0.15)
        .slice(0, 3)
        .map((b) => `${pct(b.share)} ${b.label}`)
        .join(", ");
      return `${r.name}'s range${r.allIn ? " (all-in)" : ""} looked like ${top}.`;
    })
    .join(" ") + tail;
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

/** "top 15%"; near the edge of a range, one decimal so it doesn't read "15% is outside 15%". */
function rankText(strength: number, width: number): string {
  if (strength < 0.5) return `bottom ${Math.max(1, Math.round(strength * 100))}%`;
  const top = (1 - strength) * 100;
  const near = Math.abs(top - width * 100) < 1;
  return `top ${near ? top.toFixed(1) : Math.max(1, Math.round(top))}%`;
}

function chartReview(t: Thought, took: PlayerAction, logIndex: number): DecisionReview {
  const { strength, width, position } = t.chart!;
  const rank = rankText(strength, width);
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
    else if (isSuitedAce(t.myHand) && strength >= 1 - width * 1.4) {
      note = `Good open: ${hand} ranks just outside a ${pct(width)} range from ${position} on raw strength, but suited aces play better than that. The ace blocks AA and AK, it can make the nut flush, and raising from early on makes your range look strong, so your bets after the flop get more folds.`;
    } else if (strength >= 1 - width * 1.25) {
      verdict = "close";
      best = "Raise or fold";
      note = `${hand} is on the edge of a standard ${pct(width)} opening range from ${position}. Raising and folding are about equal; just don't limp. Fine occasionally, but too many of these makes you easy to play against.`;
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
    if (!inRange && isSuitedAce(t.myHand) && strength >= 1 - width * 1.4) {
      verdict = "close";
      best = "Raise";
      note = `${hand} is just outside a ${pct(width)} opening range from ${position} on raw strength, but suited aces are worth opening: the ace blocks AA and AK, the suit makes nut flushes, and an early raise makes your range look strong. Folding is OK, raising slightly better.`;
    } else if (!inRange) note = `Good fold: ${hand} is outside a ${pct(width)} opening range from ${position}.`;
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
  let verdict = mine === best ? "good" : verdictFor(loss / bb);
  // Same play, different size (half the pot instead of a third): sizes this close
  // are judgement calls, so only a real cost is a mistake. A loss under 3% of the
  // pot is "good", and otherwise it's one step milder.
  if (verdict !== "good" && mine.action.type === best.action.type && (mine.action.type === "bet" || mine.action.type === "raise")) {
    const a = (mine.action as { to: number }).to;
    const b = (best.action as { to: number }).to;
    const pot = t.context?.pot ?? 0;
    if (Math.max(a, b) / Math.min(a, b) <= 2) {
      if (pot > 0 && loss < 0.03 * pot) verdict = "good";
      else verdict = verdict === "mistake" ? "small-mistake" : verdict === "small-mistake" ? "close" : "good";
    }
  }
  const eq = t.equity ?? 0;
  const lines: string[] = [readText(t)];
  lines.push(`With ${t.myCards} (${t.myHand}) you had about ${pct(eq)} equity against everyone.`);
  if (t.pots && t.pots.length > 1)
    lines.push(
      `With side pots: ${t.pots.map((p) => `${p.label.toLowerCase()} ${p.amount} vs ${p.against.join(" and ")}: ${pct(p.equity)}`).join("; ")}.`,
    );
  // With side pots the single pot-odds number doesn't apply; the per-pot line above replaces it.
  if (t.potOdds !== undefined && !(t.pots && t.pots.length > 1)) {
    if ((t.riskFactor ?? 1) > 1.05 && t.requiredEquity !== undefined)
      lines.push(
        `Pot odds alone say ${pct(t.potOdds)}, but with tournament pressure (bubble factor ${(t.riskFactor ?? 1).toFixed(2)}) you needed about ${pct(t.requiredEquity)}: losing chips here costs more prize equity than winning them gains.`,
      );
    else lines.push(`You needed ${pct(t.potOdds)} to call.`);
  }

  const isAggro = (o: OptionEval) => o.action.type === "bet" || o.action.type === "raise";
  // A bet is for value when you're usually ahead now or when called; otherwise it's a (semi-)bluff.
  const why = (o: OptionEval) =>
    isAggro(o) && o.isolation
      ? `to push out everyone who isn't all-in: they all fold about ${pct(o.isolation.foldChance)} of the time, leaving you ${pct(o.isolation.equityAlone)} against the all-in player`
      : isAggro(o)
      ? (o.equityWhenCalled ?? 0) >= 0.5 || eq >= 0.55
        ? `for value: you're ahead ${pct(o.equityWhenCalled ?? 0)} of the time when called`
        : `as a bluff/semi-bluff: they fold about ${pct(o.foldEquity ?? 0)} of the time`
      : "";

  if (t.image && (isAggro(mine) || isAggro(best))) {
    const story = t.image.story.join(", ");
    lines.push(`Your line so far (${story}) represents a range that beats theirs about ${pct(t.image.edge)} of the time on this board; their folds above allow for that.`);
  }
  if (t.barrelValue && mine.action.type === "call") {
    lines.push(`Calling also keeps in the hands a raise would fold, some of which bet again next street (worth about ${(t.barrelValue / bb).toFixed(1)} BB, included).`);
  }
  if (t.trap && mine.action.type === "check") {
    const reply = t.trap.bestReply === "check-raise" ? "check-raise" : t.trap.bestReply === "call" ? "call" : "fold";
    lines.push(`If you check, they bet about ${pct(t.trap.betChance)} of the time, and your best reply is to ${reply}.`);
  }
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
  const coach = createRangeBot(SOLID_REG, `coach-${hand.config.handNumber}`, () => models, { trapAware: true, imageAware: true });
  let s = startHand(hand.config, { deck: hand.initialDeck });
  const decisions: DecisionReview[] = [];
  const pending: { d: DecisionReview; took: PlayerAction; allIn: boolean }[] = [];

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
      if (thought.kind === "ev") {
        const view = publicView(s, heroId);
        d.strength = strengthReport(view, models, thought);
        d.purpose = purposes(thought, took, hand.log.slice(0, logIndex), heroId, d.strength);
      }
      decisions.push(d);
      pending.push({ d, took, allIn: e.isAllIn });
    }
    s = applyAction(s, took);
  });

  linkPlans(hand, heroId, decisions);
  const opponentName = (d: DecisionReview) => d.thought.reads.find((r) => r.steps.length)?.name ?? d.thought.reads[0]?.name;
  for (const { d, took, allIn } of pending) {
    // Your last decision on an earlier street after the flop, to explain what changed since.
    const prev = decisions.filter((x) => x.logIndex < d.logIndex && x.street !== d.street && x.street !== "preflop" && x.thought.equity !== undefined).at(-1);
    const before = prev ? { street: prev.street, equity: prev.thought.equity! } : undefined;
    d.coaching = plainCoaching(d.thought, took, d.took, d.best, d.verdict, allIn, {
      plan: d.plan,
      followUp: d.followUp,
      opponent: opponentName(d),
      before,
      strength: d.strength,
      purpose: d.purpose,
    });
    d.plain = coachingText(d.coaching);
    d.concept = conceptOf(d);
  }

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
  return {
    decisions,
    summary,
    plainSummary: plainSummary(decisions, worst, net, !!hand.result?.wentToShowdown, reveal),
    shown: reveal,
    ranges: decisions.length ? rangeStories(hand, heroId, models) : undefined,
  };
}

/** The opponent the coach talks about: whoever acted on this street, else the first who acted. */
export function keyOpponentName(t: Thought): string | undefined {
  return (t.reads.find((r) => r.steps.at(-1)?.street === t.street) ?? t.reads.find((r) => r.steps.length) ?? t.reads[0])?.name;
}

export function strengthReport(view: PublicHandState, models: Record<string, OpponentModel>, t: Thought): StrengthReport | undefined {
  const me = view.players.find((p) => p.id === view.viewerId);
  if (!me?.holeCards || me.holeCards.length < 2) return undefined;
  const hero = me.holeCards.map(cardToInt) as [number, number];
  const board = view.board.map(cardToInt);
  const names = new Set(t.reads.map((r) => r.name));
  const reads = readRanges(view, models).filter((r) => names.has(r.name));
  if (!reads.length) return undefined;
  const opponents = reads.map((r) =>
    board.length >= 3
      ? { name: r.name, position: r.position, vs: handVsRange(hero, board, r.weights) }
      : { name: r.name, position: r.position, preflop: preflopSummary(r.weights, r.steps.at(-1)?.width ?? 1) },
  );
  const beats = opponents.filter((o) => o.vs).map((o) => o.vs!.beatsYou.share);
  // Cards that help: ones that put you ahead of everyone who's likely ahead of you now.
  let helps: StrengthReport["helps"];
  const ahead = opponents.filter((o) => o.vs?.outCards && o.vs.beatsYou.share >= 0.2);
  if (ahead.length && board.length < 5) {
    const cards = ahead.map((o) => o.vs!.outCards!).reduce((a, b) => a.filter((c) => b.includes(c)));
    helps = { cards, text: describeCards(cards, [...hero, ...board]) };
  }
  return { opponents, key: keyOpponentName(t), someoneBeatsYou: beats.length >= 2 ? someoneBeatsYou(beats) : undefined, ...(helps && { helps }) };
}

export function purposes(t: Thought, took: PlayerAction, logBefore: LogEntry[], heroId: string, strength?: StrengthReport): DecisionReview["purpose"] {
  if (!t.options.length) return undefined;
  const best = t.options.reduce((a, b) => (b.ev > a.ev ? b : a));
  const mine = t.options.find((o) => sameAction(o.action, took)) ?? best;
  const key = strength?.opponents.find((o) => o.name === strength.key) ?? strength?.opponents[0];
  const extra = {
    outs: key?.vs && (strength?.someoneBeatsYou ?? key.vs.beatsYou.share) >= 0.5 ? (strength?.helps?.cards.length ?? key.vs.yourOuts) : undefined,
    opponents: t.reads.length,
    preflopAggressor: isPreflopAggressor(logBefore, heroId),
    firstBet: !streetHasBet(logBefore, t.street),
    catchUpShare: key?.vs?.catchUp?.share,
  };
  const bestP = classifyPurpose(purposeInput(t, best, { ...extra, best: true }));
  return { mine: mine === best ? bestP : classifyPurpose(purposeInput(t, mine, extra)), best: bestP };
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

/** "Raise to 1900" → "1,900". */
function amountText(label: string): string {
  const m = label.match(/(\d+)\s*$/);
  return m ? Number(m[1]).toLocaleString("en-GB") : label;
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
    const dir = tookType === bt && (bt === "bet" || bt === "raise") ? sizeDirection(worst.took, worst.best) : undefined;
    if (dir) s = `${lead}: ${where} you ${done}${bt === "raise" ? " to" : ""} ${amountText(worst.took)}, but a ${dir} ${bt} of ${amountText(worst.best)} was better.`;
    else s = `${lead}: ${where} you ${done}, but you should have ${should === "bet" ? "bet" : should === "check" ? "checked" : should === "fold" ? "folded" : should === "call" ? "called" : should === "raise" ? "raised" : "gone all-in"}.`;
    // A big mistake earlier on usually set this one up: say where it started.
    const first = decisions.find((d) => d.verdict === "mistake" && d.street !== "preflop" && bestType(d.best) === "fold");
    if (first && first !== worst && first.logIndex < worst.logIndex) {
      s += ` It started on the ${first.street}: folding there would have kept you out of trouble.`;
    }
  } else if (net < 0 && showdown) s = "You played this fine. They just had a better hand: that's luck, not a mistake.";
  else if (net < 0) s = "No mistakes. Folding when it isn't worth continuing is part of winning poker.";
  else s = "Well played.";
  if (reveal.length) s += ` ${reveal.join(" ")}`;
  return s;
}

/** The decision most worth talking about: the costliest mistake, or else your last decision. */
export function keyDecision(review: HandReview): DecisionReview | undefined {
  const flagged = review.decisions
    .filter((d) => d.verdict === "mistake" || d.verdict === "small-mistake")
    .sort((a, b) => b.evLoss - a.evLoss);
  return flagged[0] ?? review.decisions.find((d) => d.verdict === "close") ?? review.decisions.at(-1);
}

/**
 * Connect decisions that belong together. A check followed by a raise on the
 * same street is one check-raise plan; a check with a strong hand that could
 * induce a bet is a trap. Also notes what the opponent did after each check.
 */
function linkPlans(hand: HandState, heroId: string, decisions: DecisionReview[]): void {
  const byIndex = new Map(decisions.map((d) => [d.logIndex, d]));
  const log = hand.log;
  let lastCheck: DecisionReview | undefined;
  log.forEach((e, i) => {
    if (e.kind === "street") lastCheck = undefined;
    if (e.kind !== "action") return;
    const d = byIndex.get(i);
    if (e.playerId === heroId && d && e.street !== "preflop") {
      if (e.action === "check") {
        lastCheck = d;
        // What happened next on this street?
        for (let j = i + 1; j < log.length; j++) {
          const n = log[j];
          if (n.kind === "street") break;
          if (n.kind !== "action" || n.playerId === heroId) continue;
          if (n.action === "bet") { d.followUp = "they-bet"; break; }
          if (n.action === "check") d.followUp = "they-checked";
        }
        if (d.thought.trap && (d.thought.equity ?? 0) >= 0.6) d.plan = "trap";
      } else if ((e.action === "bet" || e.action === "raise") && !lastCheck) {
        d.followUp = afterBet(log, i, heroId);
        lastCheck = undefined;
      } else if (e.action === "call" && lastCheck) {
        // Checked, they bet, you called: a check-call with a strong hand is its own plan.
        if (lastCheck.plan === "trap" || (d.thought.equity ?? 0) >= 0.6) d.plan = "check-call";
        lastCheck = undefined;
      } else if (e.action === "raise" && lastCheck) {
        d.followUp = afterBet(log, i, heroId);
        d.plan = "check-raise";
        // The check was the first half of a plan that worked: judge it with the raise.
        // A weak-hand check before a bad bluff raise is just a check, judged alone.
        const raiseOk = d.verdict === "good" || d.verdict === "close";
        if (raiseOk || (lastCheck.thought.equity ?? 0) >= 0.55) lastCheck.plan = "set-up-check-raise";
        if (raiseOk && (lastCheck.verdict === "mistake" || lastCheck.verdict === "small-mistake")) lastCheck.verdict = "close";
        lastCheck = undefined;
      } else {
        lastCheck = undefined;
      }
    }
  });
}

/** After your bet or raise: did everyone fold, or did someone call? */
function afterBet(log: LogEntry[], i: number, heroId: string): "they-folded" | "they-called" | undefined {
  let called = false;
  let acted = false;
  for (let j = i + 1; j < log.length; j++) {
    const n = log[j];
    if (n.kind === "street") break;
    if (n.kind !== "action") continue;
    if (n.playerId === heroId) break;
    acted = true;
    if (n.action !== "fold") called = true;
  }
  if (!acted) return undefined;
  return called ? "they-called" : "they-folded";
}
