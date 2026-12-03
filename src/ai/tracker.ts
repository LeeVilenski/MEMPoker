/**
 * Player tracker: learns tendencies from completed hands, using only public
 * information (actions taken and cards shown at showdown). Mucked or folded
 * hole cards are never looked at.
 *
 * The stats become an OpponentModel, which shifts how the bots read and
 * predict that player. Priors keep early reads close to "standard" so a
 * couple of hands don't swing things wildly.
 */
import { cardToInt } from "@/engine/fastEval";
import type { HandState, LogEntry } from "@/engine/types";
import { COMBO_INDEX } from "./combos";
import { STANDARD_MODEL, type OpponentModel } from "./likelihood";
import { Bucket, strengthTable } from "./strength";

export interface PlayerStats {
  hands: number;
  vpip: number;
  pfr: number;
  /** Sum of the typical VPIP for each hand's table size (for a fair baseline). */
  baselineSum: number;
  postBetsRaises: number;
  postCalls: number;
  facedBet: number;
  foldedToBet: number;
  /** Showdowns after this player bet or raised the river. */
  riverAggroShowdowns: number;
  /** …of which the shown hand was a bluff (no pair or a missed draw). */
  riverBluffsShown: number;
}

const emptyStats = (): PlayerStats => ({
  hands: 0, vpip: 0, pfr: 0, baselineSum: 0, postBetsRaises: 0, postCalls: 0,
  facedBet: 0, foldedToBet: 0, riverAggroShowdowns: 0, riverBluffsShown: 0,
});

/** Typical VPIP of a solid player by table size. */
export function baselineVpip(players: number): number {
  if (players <= 2) return 0.65;
  if (players <= 4) return 0.4;
  if (players <= 6) return 0.28;
  return 0.22;
}

type Action = Extract<LogEntry, { kind: "action" }>;

export function trackHands(hands: HandState[]): Record<string, PlayerStats> {
  const stats: Record<string, PlayerStats> = {};
  const get = (id: string) => (stats[id] ??= emptyStats());

  for (const h of hands) {
    const base = baselineVpip(h.players.length);
    const actions = h.log.filter((e): e is Action => e.kind === "action");
    for (const p of h.players) {
      const s = get(p.id);
      s.hands++;
      s.baselineSum += base;
      const mine = actions.filter((a) => a.playerId === p.id);
      const pre = mine.filter((a) => a.street === "preflop");
      if (pre.some((a) => a.action === "call" || a.action === "raise")) s.vpip++;
      if (pre.some((a) => a.action === "raise")) s.pfr++;
      for (const a of mine.filter((x) => x.street !== "preflop")) {
        if (a.action === "bet" || a.action === "raise") s.postBetsRaises++;
        if (a.action === "call") s.postCalls++;
        if (a.toCallBefore > 0) {
          s.facedBet++;
          if (a.action === "fold") s.foldedToBet++;
        }
      }
    }

    // Showdown bluffs: only cards that were actually shown.
    const shown = h.log.filter((e): e is Extract<LogEntry, { kind: "showdown" }> => e.kind === "showdown");
    if (shown.length && h.board.length === 5) {
      const board = h.board.map(cardToInt);
      const table = strengthTable(board);
      for (const sd of shown) {
        const riverAggro = actions.some(
          (a) => a.playerId === sd.playerId && a.street === "river" && (a.action === "bet" || a.action === "raise"),
        );
        if (!riverAggro) continue;
        const [a, b] = sd.cards.map(cardToInt);
        const bucket = table.bucket[COMBO_INDEX[a * 52 + b]];
        const s = get(sd.playerId);
        s.riverAggroShowdowns++;
        if (bucket <= Bucket.Draw) s.riverBluffsShown++;
      }
    }
  }
  return stats;
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** Turn stats into a model, shrunk towards standard by priors. */
export function modelFromStats(s: PlayerStats | undefined, tablePlayers: number): OpponentModel {
  if (!s || !s.hands) return { ...STANDARD_MODEL };
  const base = s.baselineSum / s.hands || baselineVpip(tablePlayers);
  const K = 12;
  const vpipRate = (s.vpip + K * base) / (s.hands + K);
  const looseness = clamp(vpipRate / base, 0.5, 2.5);

  const KC = 8;
  const contRate = (s.facedBet - s.foldedToBet + KC * 0.55) / (s.facedBet + KC);
  const stickiness = clamp(contRate / 0.55, 0.5, 1.8);

  const KB = 4;
  const bluffRate = (s.riverBluffsShown + KB * 0.25) / (s.riverAggroShowdowns + KB);
  const bluffiness = clamp(STANDARD_MODEL.bluffiness * (bluffRate / 0.25), 0.3, 2.5);

  return { looseness, stickiness, bluffiness };
}

export function modelsFor(hands: HandState[], tablePlayers: number): Record<string, OpponentModel> {
  const stats = trackHands(hands);
  return Object.fromEntries(Object.entries(stats).map(([id, s]) => [id, modelFromStats(s, tablePlayers)]));
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Plain-English read of a player, as the table sees them. */
export function describeTendencies(s: PlayerStats | undefined, tablePlayers: number): { headline: string; lines: string[] } {
  if (!s || s.hands < 5) return { headline: "Not enough hands yet", lines: ["The table needs a few more hands before it adjusts to you."] };
  const m = modelFromStats(s, tablePlayers);
  const vpip = s.vpip / s.hands;
  const pfr = s.pfr / s.hands;
  const base = s.baselineSum / s.hands;
  const lines: string[] = [];
  lines.push(`VPIP ${pct(vpip)} (a solid player here is around ${pct(base)}), PFR ${pct(pfr)}.`);
  if (m.looseness > 1.25) lines.push("You play a lot of hands, so the bots give you a wider range: they'll call and value-bet you lighter.");
  else if (m.looseness < 0.8) lines.push("You play tight, so the bots respect your raises and fold more marginal hands to you.");
  if (vpip > 0.1 && pfr / vpip < 0.5) lines.push("You call much more than you raise preflop. That's a passive pattern good players punish.");
  if (s.facedBet >= 5) {
    const fold = s.foldedToBet / s.facedBet;
    lines.push(`You fold ${pct(fold)} of the time when bet into after the flop (solid is about 45%).`);
    if (m.stickiness < 0.85) lines.push("You fold to bets a lot, so expect the bots to bluff you more.");
    if (m.stickiness > 1.2) lines.push("You rarely fold to bets, so the bots bluff you less and value-bet you more.");
  }
  if (s.riverAggroShowdowns > 0) {
    lines.push(`Caught bluffing on the river ${s.riverBluffsShown} of ${s.riverAggroShowdowns} times at showdown.`);
    if (m.bluffiness > 1) lines.push("Your big river bets are less credible now: the bots will call you down more.");
    else if (s.riverAggroShowdowns >= 3 && m.bluffiness < 0.6) lines.push("You've only shown value on the river, so your big bets get a lot of respect.");
  }
  const style =
    m.looseness > 1.25 ? (pfr / Math.max(vpip, 0.01) > 0.55 ? "Loose-aggressive" : "Loose-passive")
    : m.looseness < 0.8 ? (pfr / Math.max(vpip, 0.01) > 0.55 ? "Tight-aggressive" : "Tight-passive")
    : "Fairly standard";
  return { headline: style, lines };
}
