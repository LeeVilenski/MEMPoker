/**
 * Range-based bot (phase 2).
 *
 * 1. Read each opponent's range from the public log (reader.ts).
 * 2. Work out its equity against those ranges (equity.ts).
 * 3. Value each option: fold, check, call, and several bet/raise sizes. For
 *    bets it predicts how often you fold, using the same model it reads you
 *    with, and its equity when you don't.
 * 4. Pick an option with probabilities weighted by EV (seeded, so mixed but
 *    replayable). Unopened preflop pots use position-based opening ranges.
 *
 * It only ever receives the public view: it never sees your cards.
 */
import { createRng, prettyCard } from "@/engine/cards";
import { cardToInt } from "@/engine/fastEval";
import type { PlayerAction, PublicHandState, PublicPlayerState } from "@/engine/types";
import { COMBO_INDEX, COMBO_CLASS, NUM_COMBOS, PREFLOP_STRENGTH } from "./combos";
import { equityVsRanges } from "./equity";
import {
  openWidth,
  PUSH_FOLD_BB,
  pushWidth,
  pContinuePostflop,
  pContinuePreflop,
  preflopDefend,
  STANDARD_MODEL,
  type OpponentModel,
} from "./likelihood";
import { bucketBreakdown, readRanges, relativePercentile, type OpponentRead } from "./reader";
import { chance, comparedTo, handName, likelyHands, plainHolding, seatAdvice } from "./plain";
import { Bucket, describeHolding, strengthTable } from "./strength";
import type { Bot, BotDecision } from "./types";

export interface BotProfile {
  name: string;
  /** Multiplies opening widths. */
  looseness: number;
  /** Preference for any bet/raise, in units of 5% of the pot. */
  aggression: number;
  /** Softmax temperature as a fraction of the pot: higher = more mixing. */
  temperature: number;
  /** Preference for calling, as a fraction of the pot (stations > 0, rocks < 0). */
  callBias?: number;
  /** Preference for bets/raises that are mostly bluffs (equity when called < 45%). */
  bluffBias?: number;
  /** Chance of limping instead of raising with an opening hand. */
  limpRate?: number;
}

export const SOLID_REG: BotProfile = { name: "Solid Reg", looseness: 1, aggression: 0, temperature: 0.025 };

export interface OptionEval {
  label: string;
  action: PlayerAction;
  ev: number;
  probability: number;
  foldEquity?: number;
  equityWhenCalled?: number;
  /** EV plus the bot's style preferences; what it actually chooses by. */
  score?: number;
}

export interface OpponentSummary {
  name: string;
  position: string;
  width: number;
  breakdown: { label: string; share: number }[];
  steps: { street: string; text: string; width: number }[];
}

export interface Thought {
  kind: "chart" | "ev";
  street: string;
  myCards: string;
  myHand: string;
  inPosition: boolean;
  reads: OpponentSummary[];
  equity?: number;
  potOdds?: number;
  realization?: number;
  options: OptionEval[];
  /** Unopened preflop pots: hand percentile and the opening width used. */
  chart?: { strength: number; width: number; position: string; mode?: "open" | "push"; bbs?: number };
  /** Tournament pressure: >1 means losing chips hurts more than winning them helps. */
  riskFactor?: number;
  /** Equity needed to call once tournament pressure is included. */
  requiredEquity?: number;
  /** Snapshot of the decision spot, used to explain the actual price and board. */
  context?: { pot: number; callAmount: number; heroPosition: string; heroCommittedStreet: number; board: string[] };
  chosen: string;
  summary: string;
  /** The same reasoning in plain English. */
  plain?: string;
}

export type ThinkingDecision = BotDecision & { thought: Thought };

const sig = (x: number) => 1 / (1 + Math.exp(-x));
const pct = (x: number) => `${Math.round(x * 100)}%`;

function labelFor(a: PlayerAction, legalCall: number): string {
  switch (a.type) {
    case "fold": return "Fold";
    case "check": return "Check";
    case "call": return `Call ${legalCall}`;
    case "bet": return `Bet ${a.to}`;
    case "raise": return `Raise to ${a.to}`;
  }
}

/** Is `me` last to act postflop among live players? */
function isInPosition(view: PublicHandState, me: PublicPlayerState): boolean {
  const n = view.players.length;
  const btn = view.config.buttonIndex;
  const order = Array.from({ length: n }, (_, i) => view.players[(btn + 1 + i) % n]).filter((p) => !p.folded);
  return order[order.length - 1]?.id === me.id;
}

export function createRangeBot(
  profile: BotProfile = SOLID_REG,
  seed = "range-bot",
  models: () => Record<string, OpponentModel> = () => ({}),
): Bot & { decide(view: PublicHandState, extraTos?: number[], riskFactor?: number): ThinkingDecision } {
  return {
    name: profile.name,
    /** `extraTos`: additional bet/raise sizes to evaluate (used by the coach). */
    decide(view: PublicHandState, extraTos: number[] = [], riskFactor: number = 1): ThinkingDecision {
      const BF = Math.max(1, riskFactor);
      const legal = view.legal;
      if (!legal) throw new Error("Not my turn");
      const me = view.players.find((p) => p.id === view.viewerId)!;
      const cards = me.holeCards!;
      const hero: [number, number] = [cardToInt(cards[0]), cardToInt(cards[1])];
      const board = view.board.map(cardToInt);
      const bb = view.config.bigBlind;
      const sb = view.config.smallBlind;
      const pot = view.pot;
      const toCall = legal.callAmount;
      const rng = createRng(`${seed}|${view.config.handNumber}|${view.log.length}|${me.id}`);
      const headsUp = view.players.length === 2;
      const ip = isInPosition(view, me);
      const opponentsModels = models();

      const reads = readRanges(view, opponentsModels);
      const myCombo = COMBO_INDEX[hero[0] * 52 + hero[1]];
      const myCardsText = cards.map(prettyCard).join(" ");
      const myHand = board.length ? describeHolding(hero, board) : COMBO_CLASS[myCombo];
      const preflopRaises = view.log.filter((e) => e.kind === "action" && e.street === "preflop" && e.action === "raise").length;
      const limpers = view.log.filter((e) => e.kind === "action" && e.street === "preflop" && e.action === "call" && preflopRaises === 0).length;

      const summaries = (): OpponentSummary[] =>
        reads.map((r) => ({
          name: r.name,
          position: r.position,
          width: r.steps.at(-1)?.width ?? 1,
          breakdown: bucketBreakdown(r.weights, board),
          steps: r.steps,
        }));

      const roundChips = (x: number) => Math.round(x / sb) * sb;
      const clampTo = (to: number) => Math.min(legal.maxTo, Math.max(legal.minTo, roundChips(to)));

      // -------------------------------------------------------------------
      // Unopened preflop: position-based opening ranges.
      // -------------------------------------------------------------------
      if (view.street === "preflop" && preflopRaises === 0) {
        const s = PREFLOP_STRENGTH[myCombo];
        const pctile = s >= 0.5 ? `top ${Math.max(1, Math.round((1 - s) * 100))}%` : `bottom ${Math.max(1, Math.round(s * 100))}%`;
        if (legal.canCheck) {
          // Big blind option facing limps.
          const pRaise = sig((s - 0.85) / 0.02);
          const raise = legal.canRaise && rng() < pRaise;
          const to = clampTo(bb * 3.5 + bb * limpers);
          const action: PlayerAction = raise ? { type: "raise", to } : { type: "check" };
          const chosen = labelFor(action, toCall);
          return chartDecision(action, chosen, s, 0.15, `${limpers ? "Limped" : "Unraised"} pot in the big blind. I raise roughly the top 15% here; ${COMBO_CLASS[myCombo]} is ${pctile}.`);
        }
        const behind = view.players.filter((p) => !p.folded && p.id !== me.id && !view.log.some((e) => e.kind === "action" && e.playerId === p.id)).length;

        // Short stacks: push or fold.
        const maxOther = Math.max(0, ...view.players.filter((p) => p.id !== me.id && !p.folded).map((p) => p.stack + p.committedStreet));
        const bbs = Math.min(me.stack + me.committedStreet, maxOther) / bb;
        if (bbs <= PUSH_FOLD_BB && legal.canRaise) {
          const pw = Math.min(0.95, (pushWidth(bbs, behind, headsUp) * profile.looseness) / BF ** 0.7);
          const push = rng() < sig((s - (1 - pw)) / 0.015);
          const action: PlayerAction = push ? { type: "raise", to: legal.maxTo } : { type: "fold" };
          const pressure = BF > 1.1 ? ` Tournament pressure (bubble factor ${BF.toFixed(2)}) tightens that.` : "";
          const why = `${bbs.toFixed(1)} BB from ${me.position}: push-or-fold territory. I shove about ${pct(pw)} of hands here and ${COMBO_CLASS[myCombo]} is ${pctile}.${pressure}`;
          return chartDecision(action, push ? "All-in" : "Fold", s, pw, why, "push", bbs);
        }

        const width = Math.min(0.95, openWidth(behind, headsUp) * profile.looseness);
        const pOpen = sig((s - (1 - width)) / 0.02);
        let action: PlayerAction;
        let why: string;
        const limp = legal.canCall && rng() < (profile.limpRate ?? 0);
        if (legal.canRaise && rng() < pOpen && !limp) {
          const to = clampTo((me.position === "SB" && !headsUp ? 3 : 2.5) * bb + bb * limpers);
          action = { type: "raise", to };
          why = `Unopened pot from ${me.position}. I open about ${pct(width)} of hands here and ${COMBO_CLASS[myCombo]} is ${pctile}.`;
        } else if (limp && rng() < pOpen) {
          action = { type: "call" };
          why = `${COMBO_CLASS[myCombo]} (${pctile}) is good enough to play from ${me.position}, and I like to see flops cheaply.`;
        } else if (limpers > 0 && s > 1 - width * 1.4 && toCall <= bb) {
          action = { type: "call" };
          why = `${COMBO_CLASS[myCombo]} (${pctile}) isn't strong enough to raise over the limp, but it's cheap to see a flop.`;
        } else {
          action = { type: "fold" };
          why = `Unopened pot from ${me.position}. I open about ${pct(width)} of hands here; ${COMBO_CLASS[myCombo]} (${pctile}) is outside that.`;
        }
        return chartDecision(action, labelFor(action, toCall), s, width, why, "open", bbs);
      }

      function chartDecision(
        action: PlayerAction,
        chosen: string,
        strength: number,
        width: number,
        why: string,
        mode: "open" | "push" = "open",
        bbs?: number,
      ): ThinkingDecision {
        const reasoning = `${why} ${chosen}.`;
        const hn = handName(COMBO_CLASS[myCombo]);
        const inRange = strength >= 1 - width;
        const verb = action.type === "raise" ? (mode === "push" ? "went all-in" : "raised") : action.type === "call" ? "just called" : action.type === "check" ? "checked" : "folded";
        const plain =
          mode === "push"
            ? `I was down to ${(bbs ?? 0).toFixed(0)} big blinds, so it's all-in or fold. From ${seatAdvice(me.position, "me")} I go all-in with roughly my best ${pct(width)} of hands; ${hn} ${inRange ? "is" : "isn't"} one of them, so I ${verb}.`
            : width <= 0.15 && legal!.canCheck
              ? `Nobody raised, so I ${action.type === "raise" ? "raised with a strong hand" : "took a free look at the flop"}.`
              : `From ${seatAdvice(me.position, "me")}, I play roughly my best ${pct(width)} of hands. ${hn.charAt(0).toUpperCase() + hn.slice(1)} ${inRange ? "is" : "isn't"} one of them, so I ${verb}.`;
        return {
          action,
          reasoning,
          thought: {
            kind: "chart",
            street: view.street,
            myCards: myCardsText,
            myHand,
            inPosition: ip,
            reads: summaries(),
            options: [],
            chart: { strength, width, position: me.position, mode, bbs },
            riskFactor: BF,
            chosen,
            summary: reasoning,
            plain,
          },
        };
      }

      // -------------------------------------------------------------------
      // EV-based decisions.
      // -------------------------------------------------------------------
      const street = view.street;
      const realization =
        street === "river" ? 1 : street === "preflop" ? (ip ? 0.95 : 0.82) : street === "flop" ? (ip ? 1 : 0.88) : ip ? 1 : 0.94;
      // Equity against players who are actually in the pot. Players yet to act
      // who haven't put money in voluntarily (e.g. the big blind behind a
      // shove) usually fold; their fold equity is handled in the bet options.
      const inPot = reads.filter((r) => r.steps.length > 0);
      const equity = equityVsRanges(hero, board, (inPot.length ? inPot : reads).map((r) => r.weights), rng, 1500);

      const options: OptionEval[] = [];
      if (legal.canFold) options.push({ label: "Fold", action: { type: "fold" }, ev: 0, probability: 0 });
      if (legal.canCheck) options.push({ label: "Check", action: { type: "check" }, ev: equity * realization * pot, probability: 0 });
      if (legal.canCall) {
        // No more betting after this call (we're all-in, or every opponent is): equity is fully realised.
        const opponentsAllIn = reads.every((r) => view.players.find((p) => p.id === r.playerId)!.allIn);
        const allInCall = toCall >= me.stack || opponentsAllIn;
        const R = allInCall ? 1 : realization;
        options.push({
          label: `Call ${toCall}`,
          action: { type: "call" },
          // Losses weighted by tournament pressure (BF = 1 in cash games).
          ev: equity * R * pot - (1 - equity * R) * toCall * BF,
          probability: 0,
        });
      }

      // Candidate bet/raise sizes.
      const tos = new Set<number>();
      if (legal.canBet) {
        for (const f of [0.33, 0.5, 0.75, 1, 1.5]) tos.add(clampTo(pot * f));
        if (legal.maxTo <= pot * 3) tos.add(legal.maxTo);
      } else if (legal.canRaise) {
        if (street === "preflop") {
          // Re-raise wars are for premium hands only: a 4-bet needs roughly the top 7%
          // (a few suited aces as bluffs), a 5-bet or more just QQ+/AK, and it goes all-in.
          const s = PREFLOP_STRENGTH[myCombo];
          const short = legal.maxTo <= 30 * bb;
          const fourBetBluff = /^A[2-5]s$/.test(COMBO_CLASS[myCombo]) && rng() < 0.35 / BF;
          if (preflopRaises >= 3) {
            if (s >= 0.975 || short) tos.add(legal.maxTo);
          } else if (preflopRaises === 2) {
            if (s >= 0.93 || fourBetBluff || short) {
              tos.add(clampTo(view.currentBet * 2.3));
              if (short || legal.maxTo <= view.currentBet * 3.5) tos.add(legal.maxTo);
            }
          } else {
            tos.add(clampTo(view.currentBet * (ip ? 3 : 3.7)));
            if (short) tos.add(legal.maxTo);
          }
        } else {
          tos.add(clampTo(view.currentBet * 2.5 + (pot - view.currentBet) * 0.3));
          tos.add(clampTo(view.currentBet * 3.5 + (pot - view.currentBet) * 0.3));
          if (legal.maxTo <= pot * 3 + view.currentBet) tos.add(legal.maxTo);
        }
      }

      if (legal.canBet || legal.canRaise) {
        for (const to of extraTos) if (to >= legal.minTo && to <= legal.maxTo) tos.add(to);
      }

      const table = strengthTable(board);
      const rels = reads.map((r) => relativePercentile(r.weights, table.strength));

      for (const to of [...tos].sort((a, b) => a - b)) {
        const X = to - me.committedStreet;
        let allFold = 1;
        let extraIfCalled = 0;
        const contRanges: Float64Array[] = [];
        reads.forEach((r, j) => {
          const opp = view.players.find((p) => p.id === r.playerId)!;
          const m = opponentsModels[r.playerId] ?? STANDARD_MODEL;
          if (opp.allIn) {
            contRanges.push(r.weights);
            allFold = 0;
            return;
          }
          const C = Math.min(to, opp.committedStreet + opp.stack) - opp.committedStreet;
          const facingF = C / Math.max(1, pot + X - C);
          const defend = preflopDefend(preflopRaises + 1, opp.position === "BB", headsUp, m);
          const cw = new Float64Array(NUM_COMBOS);
          let total = 0;
          let cont = 0;
          for (let i = 0; i < NUM_COMBOS; i++) {
            const w = r.weights[i];
            if (!w) continue;
            const p =
              street === "preflop"
                ? pContinuePreflop(rels[j][i], defend, m)
                : pContinuePostflop(rels[j][i], facingF, table.bucket[i] === Bucket.Draw, m);
            total += w;
            cont += w * p;
            cw[i] = w * p;
          }
          const pFold = total > 0 ? 1 - cont / total : 1;
          allFold *= pFold;
          extraIfCalled += C * (1 - pFold);
          contRanges.push(cw);
        });
        const callProb = 1 - allFold;
        const eqCalled = callProb > 0 ? equityVsRanges(hero, board, contRanges, rng, 600) : equity;
        const committedAllIn = to >= legal.maxTo;
        const R = committedAllIn || street === "river" ? 1 : realization;
        const potIfCalled = pot + X + (callProb > 0 ? extraIfCalled / callProb : 0);
        const eqR = eqCalled * R;
        const ev = allFold * pot + callProb * (eqR * (potIfCalled - X) - (1 - eqR) * X * BF);
        options.push({
          label: labelFor({ type: legal.canBet ? "bet" : "raise", to }, toCall),
          action: legal.canBet ? { type: "bet", to } : { type: "raise", to },
          ev,
          probability: 0,
          foldEquity: allFold,
          equityWhenCalled: eqCalled,
        });
      }

      // Style preferences on top of EV (zero for the solid profile).
      for (const o of options) {
        let bias = 0;
        if (o.action.type === "call") bias += (profile.callBias ?? 0) * pot;
        if (o.action.type === "bet" || o.action.type === "raise") {
          bias += profile.aggression * pot * 0.05;
          if ((o.equityWhenCalled ?? 1) < 0.45) bias += (profile.bluffBias ?? 0) * pot;
        }
        o.score = o.ev + bias;
      }

      // Softmax mixing over score.
      const T = Math.max(bb, pot) * profile.temperature;
      const best = Math.max(...options.map((o) => o.score!));
      const ws = options.map((o) => Math.exp((o.score! - best) / T));
      const sum = ws.reduce((a, b) => a + b, 0);
      options.forEach((o, i) => (o.probability = ws[i] / sum));
      let x = rng();
      let pick = options[options.length - 1];
      for (const o of options) {
        if ((x -= o.probability) <= 0) { pick = o; break; }
      }

      const potOdds = legal.canCall ? toCall / (pot + toCall) : undefined;
      const thought: Thought = {
        kind: "ev",
        street,
        myCards: myCardsText,
        myHand,
        inPosition: ip,
        reads: summaries(),
        equity,
        potOdds,
        realization,
        riskFactor: BF,
        requiredEquity: legal.canCall ? (toCall * BF) / (pot + toCall * BF) : undefined,
        context: { pot, callAmount: toCall, heroPosition: me.position, heroCommittedStreet: me.committedStreet, board: view.board.map(prettyCard) },
        options,
        chosen: pick.label,
        summary: "",
      };
      thought.summary = summarise(thought, pick);
      thought.plain = summarisePlain(thought, pick);
      return { action: pick.action, reasoning: thought.summary, thought };
    },
  };
}

export function summarisePlain(t: Thought, pick: OptionEval): string {
  const out: string[] = [];
  const read = t.reads.find((r) => r.steps.length) ?? t.reads[0];
  if (read) out.push(`I thought ${read.name === "You" ? "you" : read.name} had ${likelyHands(read.breakdown)}.`);
  const mine = t.street === "preflop" ? handName(t.myHand) : plainHolding(t.myHand);
  out.push(`With ${mine}, I'd win ${chance(t.equity ?? 0)}.`);
  const need = t.requiredEquity ?? t.potOdds;
  if (need !== undefined) out.push(`To call I needed to win ${chance(need)}: that's ${comparedTo(t.equity ?? 0, need)}.`);
  // The bot can deliberately mix actions or apply a personality preference.
  // Explain that separately from the simplified equity-versus-price comparison:
  // the full EV model also accounts for future betting, equity realisation and
  // tournament pressure.
  const ranked = [...t.options].sort((a, b) => b.ev - a.ev);
  const bestEv = ranked[0];
  if (bestEv && bestEv !== pick) {
    const styleDelta = (pick.score ?? pick.ev) - pick.ev;
    const bestStyleDelta = (bestEv.score ?? bestEv.ev) - bestEv.ev;
    if (styleDelta > bestStyleDelta + 0.001) {
      out.push(`My overall strategy slightly favoured this action, even though ${bestEv.label} had the higher raw chip estimate.`);
    } else {
      out.push(`I sometimes mix in this action to avoid becoming predictable; ${bestEv.label} was the higher-value choice this time.`);
    }
  }
  const a = pick.action.type;
  if (a === "bet" || a === "raise") {
    const value = (pick.equityWhenCalled ?? 0) >= 0.5 || (t.equity ?? 0) >= 0.55;
    out.push(value ? `I thought my hand was best, so I ${a === "bet" ? "bet" : "raised"} to get paid.` : `I thought you'd fold ${chance(pick.foldEquity ?? 0)}, so I ${a === "bet" ? "bet" : "raised"} to try to take the pot.`);
  } else if (a === "call") out.push("So I called.");
  else if (a === "fold") out.push("So I folded.");
  else out.push("So I checked.");
  return out.join(" ");
}

function summarise(t: Thought, pick: OptionEval): string {
  const parts: string[] = [];
  for (const r of t.reads) {
    const top = r.breakdown.filter((b) => b.share >= 0.1).map((b) => `${pct(b.share)} ${b.label}`);
    parts.push(`I put ${r.name} on about ${pct(r.width)} of hands: ${top.join(", ")}.`);
  }
  parts.push(`My ${t.myCards} (${t.myHand}) has ${pct(t.equity ?? 0)} equity against that.`);
  if (t.potOdds !== undefined) parts.push(`I need ${pct(t.potOdds)} to call.`);
  if (pick.foldEquity !== undefined) {
    parts.push(`I expect a fold ${pct(pick.foldEquity)} of the time, and ${pct(pick.equityWhenCalled ?? 0)} equity when called.`);
  }
  const ranked = [...t.options].sort((a, b) => b.ev - a.ev);
  if (ranked[0] !== pick) {
    const styleDriven = (pick.score ?? pick.ev) - pick.ev > 0.001 || (ranked[0].score ?? ranked[0].ev) < ranked[0].ev - 0.001;
    parts.push(
      styleDriven
        ? `(${ranked[0].label} rated higher on EV, but this suits how I play.)`
        : `(${ranked[0].label} was slightly higher EV; I mix to stay unpredictable.)`,
    );
  }
  parts.push(`${pick.label}.`);
  return parts.join(" ");
}

