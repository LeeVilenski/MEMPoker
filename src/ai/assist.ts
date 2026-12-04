/**
 * The live hand helper: while it's your turn, how strong your hand is
 * against what the others likely have, what calling costs, and (if you ask
 * for it) the play the coach would make and why.
 *
 * Fair play: it only ever gets your public view, the same information you
 * have at the table: your own cards, the board and the betting. It never
 * sees anyone else's cards or the deck.
 */
import type { PlayerAction, PublicHandState } from "@/engine/types";
import type { PurposeResult } from "./betPurpose";
import { purposes, strengthReport } from "./coach";
import type { OpponentModel } from "./likelihood";
import { CLASS_PERCENTILE } from "./combos";
import { chance, handName, plainHolding, potShare, raiseShare, rangeCutoff, startingRank } from "./plain";
import { liveRows } from "./plainCoach";
import { createRangeBot, SOLID_REG, type OptionEval } from "./rangeBot";

export type HelperMode = "off" | "strength" | "suggest";

export interface HandAssist {
  /** Which decision this is for: the hand and how far the log had got. */
  handNumber: number;
  logLength: number;
  /** The helper setting this was made for. */
  mode: Exclude<HelperMode, "off">;
  /** Your hand in words, with how often it wins from here. */
  you: string;
  /** After the flop: how your hand stacks up, one short line each (split on "\n"). */
  strength?: string;
  /** What the key opponent's betting says, with example hands. */
  table?: string;
  /** Facing a bet: what calling costs and how often you need to win. */
  price?: string;
  /** Only in "suggest" mode. */
  suggestion?: {
    /** "Bet 300 (¾ pot)", "Fold", "Call 200". */
    label: string;
    /** For bets and raises: the size next to the pot (and the big blind before the flop). */
    sizing?: string;
    action: PlayerAction;
    purpose?: PurposeResult;
    why?: string;
    /** Another option that's about as good, when there is one. */
    alsoFine?: string;
  };
}

/** Options within this many big blinds of the best are "about as good". */
const CLOSE_BB = 0.3;

function withPotShare(o: OptionEval, pot: number, committed: number, call: number): string {
  if (o.action.type !== "bet" && o.action.type !== "raise") return o.label;
  return `${o.label} (${raiseShare(o.action.to, committed, call, pot, true)})`;
}

const n0 = (x: number) => Math.round(x).toLocaleString("en-GB");

/** 2.5 → "2.5", 3 → "3". */
const bbText = (x: number) => (Math.abs(x - Math.round(x)) < 0.05 ? String(Math.round(x)) : x.toFixed(1));

/**
 * What a bet or raise means in chips: how big the pot is, and how big your
 * bet is next to it. Before the flop raises are usually counted in big
 * blinds, so that's given too.
 * "That's 2.5 big blinds. There's 500 in the pot, so you'd put in about the size of the pot."
 */
export function sizingSentence(action: PlayerAction, view: PublicHandState): string | undefined {
  if (action.type !== "bet" && action.type !== "raise") return undefined;
  const me = view.players.find((p) => p.id === view.viewerId);
  const committed = me?.committedStreet ?? 0;
  const call = Math.max(0, Math.min(view.currentBet - committed, me?.stack ?? Infinity));
  const put = action.to - committed;
  const pot = view.pot;
  // Measured like the bet buttons: a raise is call first, then the raise against the pot after your call.
  const potLine = call > 0
    ? `There's ${n0(pot)} in the pot and ${n0(call)} to call. Raising to ${n0(action.to)} means calling ${n0(call)}, then adding ${n0(put - call)} more: ${raiseShare(action.to, committed, call, pot)} once you've called (${n0(pot + call)}).`
    : `There's ${n0(pot)} in the pot, so you'd put in ${n0(put)}: ${potShare(put, pot)}.`;
  if (view.street !== "preflop") return potLine;
  return `That's ${bbText(action.to / view.config.bigBlind)} big blinds. ${potLine}`;
}

function actionLabel(a: PlayerAction, call: number): string {
  if (a.type === "raise") return `Raise to ${a.to}`;
  if (a.type === "bet") return `Bet ${a.to}`;
  if (a.type === "call") return `Call ${call}`;
  return a.type === "check" ? "Check" : "Fold";
}

/** The chart play with no mixing: in the range you raise (or shove), outside it you check or fold. */
function chartAction(botAction: PlayerAction, inRange: boolean, view: PublicHandState, mode?: "open" | "push"): PlayerAction {
  const legal = view.legal;
  if (!legal) return botAction;
  if (!inRange) return legal.canCheck ? { type: "check" } : { type: "fold" };
  if (botAction.type === "raise") return botAction;
  if (!legal.canRaise) return legal.canCheck ? { type: "check" } : botAction;
  if (mode === "push") return { type: "raise", to: legal.maxTo };
  const bb = view.config.bigBlind;
  const sb = view.config.smallBlind;
  const limpers = view.log.filter((e) => e.kind === "action" && e.street === "preflop" && e.action === "call").length;
  const me = view.players.find((p) => p.id === view.viewerId);
  const live = view.players.filter((p) => !p.folded).length;
  const base = legal.canCheck ? 3.5 : me?.position === "SB" && live > 2 ? 3 : 2.5;
  const to = Math.min(legal.maxTo, Math.max(legal.minTo, Math.round((base * bb + bb * limpers) / sb) * sb));
  return { type: "raise", to };
}

export function assistHand(view: PublicHandState, models: Record<string, OpponentModel>, mode: Exclude<HelperMode, "off">, riskFactor = 1): HandAssist {
  const coach = createRangeBot(SOLID_REG, `assist-${view.config.handNumber}-${view.log.length}`, () => models, { trapAware: true, imageAware: true });
  const decision = coach.decide(view, [], riskFactor);
  const t = decision.thought;
  const base = { handNumber: view.config.handNumber, logLength: view.log.length, mode };

  // Nobody has raised yet before the flop: it's about your two cards and your seat.
  if (t.kind === "chart" && t.chart) {
    const { strength, width } = t.chart;
    const inRange = strength >= 1 - width;
    const rank = startingRank(t.myHand, CLASS_PERCENTILE);
    const cut = rangeCutoff(width, CLASS_PERCENTILE);
    const you = `You have ${handName(t.myHand)}${rank ? `: ${rank}` : ""}. From your seat, good players only play about the best ${cut.count} of the 169, down to about ${cut.edge}. ${inRange ? "Yours is one of them." : "Yours isn't."}`;
    const out: HandAssist = { ...base, you };
    if (mode === "suggest") {
      // The bots mix it up near the edge of their range so they're harder to read. A coach
      // shouldn't: suggest exactly what the line above says (in the range → raise, else don't).
      const action = chartAction(decision.action, inRange, view, t.chart.mode);
      const raise = action.type === "raise";
      const sizing = sizingSentence(action, view);
      out.suggestion = {
        label: actionLabel(action, view.legal?.callAmount ?? 0),
        action,
        ...(sizing && { sizing }),
        why: raise
          ? "Raise rather than just call: you win the blinds when everyone folds, and you build a pot with a good hand."
          : action.type === "check"
            ? "Nobody raised, so you see the flop for free."
            : "Folding weak hands before the flop costs nothing. Wait for a better one.",
      };
    }
    return out;
  }

  const strength = strengthReport(view, models, t);
  const holding = t.street === "preflop" ? handName(t.myHand) : plainHolding(t.myHand);
  // Before the flop "Ace-King suited" reads fine bare; after it, "a pair of jacks" / "no pair" need care.
  const article = t.street === "preflop" || /^(a |an |no |two |three |four )/i.test(holding) ? "" : "a ";
  // With the strength lines (which name your hand) this is just the overall chance.
  const you = strength && t.street !== "preflop"
    ? `If the hand plays out to the end, you'd win ${chance(t.equity ?? 0)}.`
    : `You have ${article}${holding}. If the hand plays out, you'd win ${chance(t.equity ?? 0)}.`;

  let best: { label: string; purpose?: PurposeResult } | undefined;
  let suggestion: HandAssist["suggestion"];
  if (mode === "suggest" && t.options.length) {
    const sorted = [...t.options].sort((a, b) => b.ev - a.ev);
    const top = sorted[0];
    const p = purposes(t, top.action, view.log, view.viewerId, strength);
    best = { label: top.label, purpose: p?.best };
    const pot = t.context?.pot ?? view.pot;
    const committed = t.context?.heroCommittedStreet ?? 0;
    const call = t.context?.callAmount ?? 0;
    const runnerUp = sorted.find((o) => o.action.type !== top.action.type);
    const bb = view.config.bigBlind;
    suggestion = {
      label: withPotShare(top, pot, committed, call),
      action: top.action,
      ...(sizingSentence(top.action, view) && { sizing: sizingSentence(top.action, view) }),
      purpose: p?.best,
      alsoFine: runnerUp && top.ev - runnerUp.ev <= CLOSE_BB * bb ? `${withPotShare(runnerUp, pot, committed, call)} is about as good here.` : undefined,
    };
  }

  const rows = liveRows(t, strength, best);
  return {
    ...base,
    you,
    ...(rows.strength && { strength: rows.strength }),
    ...(rows.table && { table: rows.table }),
    ...(rows.price && { price: rows.price }),
    ...(suggestion && { suggestion: { ...suggestion, ...(rows.why && { why: rows.why }) } }),
  };
}
