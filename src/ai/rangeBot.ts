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
import { buildPots } from "@/engine/game";
import { equityByPot, equityVsRanges } from "./equity";
import {
  openWidth,
  pBet,
  pCall,
  pCheck,
  pRaise,
  PUSH_FOLD_BB,
  pushWidth,
  pContinuePostflop,
  pContinuePreflop,
  preflopDefend,
  STANDARD_MODEL,
  type OpponentModel,
} from "./likelihood";
import { bucketBreakdown, percentileAgainst, readRanges, relativePercentile, type OpponentRead } from "./reader";
import { chance, comparedTo, handName, likelyHands, plainHolding, seatAdvice } from "./plain";
import { Bucket, describeHolding, strengthTable, type StrengthTable } from "./strength";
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
  /** Per opponent (same order as Thought.reads): how often each one folds. All-in players never do. */
  foldBy?: number[];
  equityWhenCalled?: number;
  /**
   * Bets/raises when someone is already all-in: how often everyone else folds
   * (leaving you against the all-in player alone), and your equity then.
   */
  isolation?: { foldChance: number; equityAlone: number };
  /**
   * River bets against one player: how often the bet folds a hand that beats
   * yours (the bluff part of the bet), and how often a hand you beat anyway.
   */
  foldsBetter?: number;
  foldsWorse?: number;
  /** River bets against one player: when they hold a better hand, how often it folds. */
  betterFoldRate?: number;
  /** EV plus the bot's style preferences; what it actually chooses by. */
  score?: number;
}

export interface OpponentSummary {
  name: string;
  position: string;
  width: number;
  breakdown: { label: string; share: number }[];
  steps: { street: string; text: string; width: number }[];
  /** All-in already: they can't fold to a bet or raise. */
  allIn?: boolean;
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
  /**
   * Set when checking could be a trap (coach only): how often the opponent bets
   * into a check, and the best reply when they do.
   */
  trap?: { betChance: number; bestReply: "fold" | "call" | "check-raise"; replyEv: number; checkBackEv: number; callEv?: number; raiseEv?: number };
  /**
   * How you look to the others (coach only): the range your betting has
   * represented, and how often it beats the hands they hold. A strong-looking
   * line makes them fold more, so it changes what your bets are worth.
   */
  image?: { edge: number; story: string[] };
  /** Facing a bet with a strong hand (coach only): chips a call wins later from bluffs a raise would fold out. */
  barrelValue?: number;
  /**
   * Set when a call ends the betting and there are side pots: each pot you can
   * win, who else can win it, and how often you do.
   */
  pots?: { label: string; amount: number; against: string[]; equity: number }[];
  /** Snapshot of the decision spot, used to explain the actual price and board. */
  context?: { pot: number; callAmount: number; heroPosition: string; heroCommittedStreet: number; board: string[]; seats?: number; /** Chips you have left behind. */ heroStack?: number; /** Biggest stack (with this street's bets) among opponents still in. */ biggestOpponent?: number };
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

/** How much weight the coach gives to "what you've represented" when predicting the others. */
const IMAGE_WEIGHT = 0.5;

/**
 * Your range as the other players read it, after a further action of yours
 * (a check, a bet of `f` × pot, a call or a raise). Public information only.
 */
function imageAfter(image: Float64Array, table: StrengthTable, kind: "check" | "bet" | "call" | "raise", f = 0): Float64Array {
  const rel = relativePercentile(image, table.strength);
  const out = new Float64Array(NUM_COMBOS);
  for (let i = 0; i < NUM_COMBOS; i++) {
    const w = image[i];
    if (!w) continue;
    const draw = table.bucket[i] === Bucket.Draw;
    const p =
      kind === "check" ? pCheck(rel[i])
      : kind === "bet" ? pBet(rel[i], f, draw, STANDARD_MODEL)
      : kind === "call" ? pCall(rel[i], f, STANDARD_MODEL)
      : pRaise(rel[i], draw, STANDARD_MODEL);
    out[i] = w * p;
  }
  return out;
}

/**
 * Each opponent hand's strength as they'd judge it: partly where it sits in
 * their own range, partly how it does against the range you've represented.
 * With no image this is just the first.
 */
function effectiveRel(own: Float32Array, image: Float64Array | undefined, table: StrengthTable): Float32Array {
  if (!image) return own;
  const vs = percentileAgainst(image, table.strength);
  const out = new Float32Array(NUM_COMBOS);
  for (let i = 0; i < NUM_COMBOS; i++) out[i] = (1 - IMAGE_WEIGHT) * own[i] + IMAGE_WEIGHT * vs[i];
  return out;
}

/**
 * Chance a hand continues against your bet once it judges itself against the
 * range you've represented: the bots call when their equity against your
 * range beats the price, and `vs` (the share of your range it beats) is that
 * equity on the river and close to it before. Blended with the standard
 * defence model, which keeps the "don't over-fold" pressure in.
 */
function continueWithImage(own: number, vs: number | undefined, need: number): number {
  if (vs === undefined) return own;
  const byImage = sig((vs - need) / 0.05);
  return (1 - IMAGE_WEIGHT) * own + IMAGE_WEIGHT * byImage;
}

/**
 * The extra a call wins over the next street: the hands that would fold to a
 * raise (mostly bluffs) stay in, and some of them bet again. Raising throws
 * that away; it's the reason to check-call a strong hand on a dry board.
 * `w`: their betting range. `foldToRaise[i]`: chance hand i folds to a raise.
 */
function bluffBarrelValue(
  hero: [number, number],
  board: number[],
  w: Float64Array,
  foldToRaise: Float64Array,
  rel: Float32Array,
  table: StrengthTable,
  m: OpponentModel,
  nextBet: number,
  BF: number,
  rng: () => number,
): number {
  if (nextBet <= 0) return 0;
  const barrel = new Float64Array(NUM_COMBOS);
  let total = 0;
  let share = 0;
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (!w[i]) continue;
    total += w[i];
    barrel[i] = w[i] * foldToRaise[i] * pBet(rel[i], 0.6, table.bucket[i] === Bucket.Draw, m);
    share += barrel[i];
  }
  if (total <= 0 || share <= 0) return 0;
  const eq = equityVsRanges(hero, board, [barrel], rng, 400);
  return Math.max(0, (share / total) * nextBet * (eq - (1 - eq) * BF));
}

/**
 * The value of checking when one opponent is still to act after us on this
 * street. They either check back (we realise our equity against their
 * checking hands) or bet into us, and then we pick the best of folding,
 * calling and check-raising against the hands they bet with.
 */
function trapValue(
  view: PublicHandState,
  me: PublicPlayerState,
  reads: OpponentRead[],
  models: Record<string, OpponentModel>,
  hero: [number, number],
  board: number[],
  pot: number,
  realization: number,
  BF: number,
  rng: () => number,
  image?: Float64Array,
): { ev: number; info: NonNullable<Thought["trap"]> } | null {
  const live = reads.filter((r) => {
    const p = view.players.find((x) => x.id === r.playerId);
    return p && !p.folded;
  });
  if (live.length !== 1) return null;
  const r = live[0];
  const opp = view.players.find((x) => x.id === r.playerId)!;
  // Only a trap if they act after us and both of us still have chips to bet.
  if (isInPosition(view, me) || opp.allIn || opp.stack <= 0 || me.stack <= 0) return null;
  const m = models[r.playerId] ?? STANDARD_MODEL;
  const table = strengthTable(board);
  // After your check they see a range with fewer strong hands, so they bet more.
  const imageCheck = image ? imageAfter(image, table, "check") : undefined;
  const rel = effectiveRel(relativePercentile(r.weights, table.strength), imageCheck, table);
  const f = 0.6; // a typical bet into a check
  const B = Math.max(1, Math.min(Math.round(pot * f), opp.stack, me.stack));
  const betW = new Float64Array(NUM_COMBOS);
  const checkW = new Float64Array(NUM_COMBOS);
  let total = 0;
  let betting = 0;
  for (let i = 0; i < NUM_COMBOS; i++) {
    const w = r.weights[i];
    if (!w) continue;
    const pb = pBet(rel[i], B / pot, table.bucket[i] === Bucket.Draw, m);
    betW[i] = w * pb;
    checkW[i] = w * (1 - pb);
    total += w;
    betting += w * pb;
  }
  if (total <= 0) return null;
  const betChance = betting / total;
  const eqCheck = equityVsRanges(hero, board, [checkW], rng, 600);
  const checkBackEv = eqCheck * realization * pot;

  // They bet B: the pot is now pot + B.
  const potB = pot + B;
  const eqBet = equityVsRanges(hero, board, [betW], rng, 600);
  const R = view.street === "river" ? 1 : realization;
  const callAllIn = B >= me.stack;
  let callEv = eqBet * (callAllIn ? 1 : R) * potB - (1 - eqBet * (callAllIn ? 1 : R)) * B * BF;
  // Check-raise to about 3× their bet (or all-in if that's most of our stack).
  let X = Math.min(me.stack, B * 3);
  if (X > me.stack * 0.6) X = me.stack;
  let crEv = -Infinity;
  const relBetOwn = relativePercentile(betW, table.strength);
  if (X > B && opp.stack > B) {
    const C = Math.min(X, opp.stack) - B;
    const facingF = C / Math.max(1, potB + X - C);
    // A check-raise tells a strong story: they judge their hand against it.
    const vsCr = imageCheck ? percentileAgainst(imageAfter(imageCheck, table, "raise"), table.strength) : undefined;
    const needCr = C / Math.max(1, potB + X + C);
    const contW = new Float64Array(NUM_COMBOS);
    const foldToRaise = new Float64Array(NUM_COMBOS);
    let bt = 0;
    let cont = 0;
    for (let i = 0; i < NUM_COMBOS; i++) {
      const w = betW[i];
      if (!w) continue;
      const pc = continueWithImage(pContinuePostflop(relBetOwn[i], facingF, table.bucket[i] === Bucket.Draw, m), vsCr?.[i], needCr);
      contW[i] = w * pc;
      foldToRaise[i] = 1 - pc;
      bt += w;
      cont += w * pc;
    }
    // Calling instead keeps those folding hands in for another street.
    if (view.street !== "river" && !callAllIn) {
      const nextBet = Math.min(Math.round((potB + B) * 0.6), opp.stack - B, me.stack - B);
      const relNext = effectiveRel(relBetOwn, imageCheck ? imageAfter(imageCheck, table, "call", B / potB) : undefined, table);
      callEv += bluffBarrelValue(hero, board, betW, foldToRaise, relNext, table, m, nextBet, BF, rng);
    }
    const pFold = bt > 0 ? 1 - cont / bt : 1;
    const eqC = cont > 0 ? equityVsRanges(hero, board, [contW], rng, 600) : eqBet;
    const Rc = X >= me.stack || view.street === "river" ? 1 : realization;
    const eqR = eqC * Rc;
    crEv = pFold * potB + (1 - pFold) * (eqR * (potB + C) - (1 - eqR) * X * BF);
  }
  const replies: [NonNullable<Thought["trap"]>["bestReply"], number][] = [["fold", 0], ["call", callEv], ["check-raise", crEv]];
  const [bestReply, replyEv] = replies.reduce((a, b) => (b[1] > a[1] ? b : a));
  return {
    ev: betChance * replyEv + (1 - betChance) * checkBackEv,
    info: { betChance, bestReply, replyEv, checkBackEv, callEv, raiseEv: crEv },
  };
}

export function createRangeBot(
  profile: BotProfile = SOLID_REG,
  seed = "range-bot",
  models: () => Record<string, OpponentModel> = () => ({}),
  /**
   * `trapAware`: value a check by what happens next when the opponent may bet
   * into it (a trap or check-raise), not just by the current pot. Used by the
   * coach; the playing bots keep the simpler valuation.
   * `imageAware`: when predicting how the others react, account for the range
   * your own line has represented, as the bots themselves do when they decide.
   */
  opts: { trapAware?: boolean; imageAware?: boolean } = {},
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
          allIn: !!view.players.find((p) => p.id === r.playerId)?.allIn,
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
      let realization =
        street === "river" ? 1 : street === "preflop" ? (ip ? 0.95 : 0.82) : street === "flop" ? (ip ? 1 : 0.88) : ip ? 1 : 0.94;
      // Equity against players who are actually in the pot. Players yet to act
      // who haven't put money in voluntarily (e.g. the big blind behind a
      // shove) usually fold; their fold equity is handled in the bet options.
      const inPot = reads.filter((r) => r.steps.length > 0);
      const equity = equityVsRanges(hero, board, (inPot.length ? inPot : reads).map((r) => r.weights), rng, 1500);
      // Weak hands don't get to see every card for free: they face bets and
      // fold, so they win less than their raw equity. Strong hands win more,
      // because they get paid on later streets. (Coach only.)
      if (opts.imageAware && street !== "river" && street !== "preflop") realization *= Math.min(1.12, Math.max(0.7, 0.55 + 0.9 * equity));

      // How you look: your range as the others read it from your betting so far.
      const table = strengthTable(board);
      let image: Float64Array | undefined;
      let imageInfo: Thought["image"];
      if (opts.imageAware && board.length >= 3) {
        const other = view.players.find((p) => p.id !== me.id && !p.folded);
        const read = other ? readRanges({ ...view, viewerId: other.id }).find((r) => r.playerId === me.id) : undefined;
        if (read) {
          image = read.weights;
          const vs = percentileAgainst(image, table.strength);
          let w = 0;
          let beat = 0;
          for (const r of inPot.length ? inPot : reads)
            for (let i = 0; i < NUM_COMBOS; i++) if (r.weights[i]) { w += r.weights[i]; beat += r.weights[i] * (1 - vs[i]); }
          imageInfo = { edge: w > 0 ? beat / w : 0.5, story: read.steps.map((x) => x.text) };
        }
      }

      const options: OptionEval[] = [];
      if (legal.canFold) options.push({ label: "Fold", action: { type: "fold" }, ev: 0, probability: 0 });
      let trap: Thought["trap"];
      let potShares: Thought["pots"];
      let checkEv = equity * realization * pot;
      if (opts.trapAware && legal.canCheck && board.length >= 3) {
        const t = trapValue(view, me, reads, opponentsModels, hero, board, pot, realization, BF, rng, image);
        if (t) {
          trap = t.info;
          checkEv = t.ev;
        }
      }
      if (legal.canCheck) options.push({ label: "Check", action: { type: "check" }, ev: checkEv, probability: 0 });
      if (legal.canCall) {
        // No more betting after this call (we're all-in, or every opponent is): equity is fully realised.
        const opponentsAllIn = reads.every((r) => view.players.find((p) => p.id === r.playerId)!.allIn);
        const allInCall = toCall >= me.stack || opponentsAllIn;
        const R = allInCall ? 1 : realization;
        // Losses weighted by tournament pressure (BF = 1 in cash games).
        let callEv = equity * R * pot - (1 - equity * R) * toCall * BF;
        // When the call ends the betting and someone is all-in for less, there are side pots:
        // losing to the all-in player still leaves the side pot to win against the others.
        const anyOppAllIn = reads.some((r) => view.players.find((p) => p.id === r.playerId)!.allIn);
        if (allInCall && anyOppAllIn && reads.length > 1) {
          const after = view.players.map((p) => ({ id: p.id, folded: p.folded, committedTotal: p.committedTotal + (p.id === me.id ? toCall : 0) }));
          const pots = buildPots(after, view.deadMoney ?? 0).filter((pt) => pt.eligible.includes(me.id) && pt.eligible.length > 1);
          if (pots.length > 1) {
            const idx = new Map(reads.map((r, i) => [r.playerId, i]));
            const shares = pots.map((pt) => ({ amount: pt.amount, eligible: pt.eligible.filter((id) => id !== me.id).map((id) => idx.get(id)!) }));
            const r = equityByPot(hero, board, reads.map((x) => x.weights), shares, toCall, rng, 1500);
            callEv = r.gain - r.loss * BF;
            potShares = pots.map((pt, k) => ({
              label: pt.label,
              amount: pt.amount,
              against: pt.eligible.filter((id) => id !== me.id).map((id) => reads[idx.get(id)!].name),
              equity: r.perPot[k],
            }));
          }
        }
        options.push({ label: `Call ${toCall}`, action: { type: "call" }, ev: callEv, probability: 0 });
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

      const rels = reads.map((r) => relativePercentile(r.weights, table.strength));
      // A reference raise's fold-outs, for the value of just calling (below).
      let foldToRaise: Float64Array | undefined;

      for (const to of [...tos].sort((a, b) => a - b)) {
        const X = to - me.committedStreet;
        let allFold = 1;
        let extraIfCalled = 0;
        const contRanges: Float64Array[] = [];
        const foldBy: number[] = [];
        const callAmt: number[] = [];
        const splitFolds = street === "river" && reads.length === 1;
        const heroMade = table.made[myCombo];
        let foldBetter = 0;
        let foldWorse = 0;
        let betterW = 0;
        let betterRate = 0;
        reads.forEach((r, j) => {
          const opp = view.players.find((p) => p.id === r.playerId)!;
          const m = opponentsModels[r.playerId] ?? STANDARD_MODEL;
          if (opp.allIn) {
            contRanges.push(r.weights);
            foldBy.push(0);
            callAmt.push(0);
            allFold = 0;
            return;
          }
          const C = Math.min(to, opp.committedStreet + opp.stack) - opp.committedStreet;
          const facingF = C / Math.max(1, pot + X - C);
          const defend = preflopDefend(preflopRaises + 1, opp.position === "BB", headsUp, m);
          // They judge their hand against the story this bet or raise tells.
          const rel = rels[j];
          const vs =
            street !== "preflop" && image
              ? percentileAgainst(imageAfter(image, table, legal.canBet ? "bet" : "raise", X / Math.max(1, pot)), table.strength)
              : undefined;
          const need = C / Math.max(1, pot + X + C);
          const fold = new Float64Array(NUM_COMBOS);
          const cw = new Float64Array(NUM_COMBOS);
          let total = 0;
          let cont = 0;
          for (let i = 0; i < NUM_COMBOS; i++) {
            const w = r.weights[i];
            if (!w) continue;
            const p =
              street === "preflop"
                ? pContinuePreflop(rel[i], defend, m)
                : continueWithImage(pContinuePostflop(rel[i], facingF, table.bucket[i] === Bucket.Draw, m), vs?.[i], need);
            fold[i] = 1 - p;
            if (splitFolds) {
              if (table.made[i] > heroMade) { foldBetter += w * (1 - p); betterW += w; }
              else if (table.made[i] < heroMade) foldWorse += w * (1 - p);
            }
            total += w;
            cont += w * p;
            cw[i] = w * p;
          }
          const pFold = total > 0 ? 1 - cont / total : 1;
          if (splitFolds && total > 0) {
            betterRate = betterW > 0 ? foldBetter / betterW : 0;
            foldBetter /= total;
            foldWorse /= total;
          }
          allFold *= pFold;
          if (!foldToRaise && legal.canRaise) foldToRaise = fold;
          foldBy.push(pFold);
          callAmt.push(C);
          extraIfCalled += C * (1 - pFold);
          contRanges.push(cw);
        });
        const committedAllIn = to >= legal.maxTo;
        const R = committedAllIn || street === "river" ? 1 : realization;
        // With someone all-in the pot can't be won without a showdown, but the raise can
        // still make everyone else fold, leaving you against the all-in player(s) alone.
        const allInIdx = reads.map((r, j) => (view.players.find((p) => p.id === r.playerId)!.allIn ? j : -1)).filter((j) => j >= 0);
        const liveIdx = reads.map((_, j) => j).filter((j) => !allInIdx.includes(j));
        let isolation: OptionEval["isolation"];
        let ev: number;
        let eqCalled: number;
        if (allInIdx.length && liveIdx.length) {
          const liveFold = liveIdx.reduce((a, j) => a * foldBy[j], 1);
          const contProb = 1 - liveFold;
          const equityAlone = equityVsRanges(hero, board, allInIdx.map((j) => reads[j].weights), rng, 600);
          isolation = { foldChance: liveFold, equityAlone };
          // Everyone else folds: you only risk what matches the bets already made.
          const evAlone = equityAlone * pot - (1 - equityAlone) * toCall * BF;
          eqCalled = contProb > 0 ? equityVsRanges(hero, board, contRanges, rng, 600) : equityAlone;
          const potIfCont = pot + X + (contProb > 0 ? extraIfCalled / contProb : 0);
          const eqR = eqCalled * R;
          ev = liveFold * evAlone + contProb * (eqR * (potIfCont - X) - (1 - eqR) * X * BF);
        } else if (opts.imageAware && board.length >= 3 && reads.length >= 2 && reads.length <= 5 && allFold < 1) {
          // Several players: usually only one or two of them call. Value each
          // set of callers on its own (its chance, its pot, your equity against
          // just those hands) rather than as if everyone always calls.
          const n = reads.length;
          let evCalled = 0;
          let eqSum = 0;
          let pSum = 0;
          for (let mask = 1; mask < 1 << n; mask++) {
            let p = 1;
            let potS = pot + X;
            const rs: Float64Array[] = [];
            for (let j = 0; j < n; j++) {
              const q = 1 - foldBy[j];
              if (mask & (1 << j)) {
                p *= q;
                potS += callAmt[j];
                rs.push(contRanges[j]);
              } else p *= 1 - q;
            }
            if (p < 0.002) continue;
            const e = equityVsRanges(hero, board, rs, rng, 300);
            const eR = e * R;
            evCalled += p * (eR * (potS - X) - (1 - eR) * X * BF);
            eqSum += p * e;
            pSum += p;
          }
          const callProb = 1 - allFold;
          eqCalled = pSum > 0 ? eqSum / pSum : equity;
          ev = allFold * pot + (pSum > 0 ? (evCalled * callProb) / pSum : 0);
        } else {
          const callProb = 1 - allFold;
          eqCalled = callProb > 0 ? equityVsRanges(hero, board, contRanges, rng, 600) : equity;
          const potIfCalled = pot + X + (callProb > 0 ? extraIfCalled / callProb : 0);
          const eqR = eqCalled * R;
          ev = allFold * pot + callProb * (eqR * (potIfCalled - X) - (1 - eqR) * X * BF);
        }
        options.push({
          label: labelFor({ type: legal.canBet ? "bet" : "raise", to }, toCall),
          action: legal.canBet ? { type: "bet", to } : { type: "raise", to },
          ev,
          probability: 0,
          foldEquity: allFold,
          foldBy,
          equityWhenCalled: eqCalled,
          isolation,
          ...(splitFolds ? { foldsBetter: foldBetter, foldsWorse: foldWorse, betterFoldRate: betterRate } : {}),
        });
      }

      // Facing a bet with a strong hand: calling keeps in the bluffs a raise
      // would fold, and some of them bet again next street.
      let barrelValue: number | undefined;
      const callOpt = options.find((o) => o.action.type === "call");
      const live = reads.filter((r) => !view.players.find((p) => p.id === r.playerId)!.folded);
      if (opts.trapAware && callOpt && foldToRaise && street !== "preflop" && street !== "river" && live.length === 1 && equity >= 0.5) {
        const opp = view.players.find((p) => p.id === live[0].playerId)!;
        const nextPot = pot + toCall;
        const nextBet = Math.min(Math.round(nextPot * 0.6), opp.stack, me.stack - toCall);
        if (!opp.allIn && nextBet > 0) {
          const m = opponentsModels[opp.id] ?? STANDARD_MODEL;
          const idx = reads.indexOf(live[0]);
          const facing = toCall / Math.max(1, pot - toCall);
          const relNext = effectiveRel(rels[idx], image ? imageAfter(image, table, "call", facing) : undefined, table);
          barrelValue = bluffBarrelValue(hero, board, live[0].weights, foldToRaise, relNext, table, m, nextBet, BF, rng);
          callOpt.ev += barrelValue;
        }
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
        trap,
        image: imageInfo,
        barrelValue,
        pots: potShares,
        riskFactor: BF,
        requiredEquity: legal.canCall ? (toCall * BF) / (pot + toCall * BF) : undefined,
        context: { pot, callAmount: toCall, heroPosition: me.position, heroCommittedStreet: me.committedStreet, board: view.board.map(prettyCard), seats: view.players.length, heroStack: me.stack, biggestOpponent: Math.max(0, ...reads.map((r) => { const p = view.players.find((x) => x.id === r.playerId); return p ? p.stack + p.committedStreet : 0; })) },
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

