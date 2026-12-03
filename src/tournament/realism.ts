/**
 * Measures how a simulated tournament unfolds, to check it against real
 * tournaments. Used by the realism test and for tuning.
 *
 * Benchmarks (live and online MTTs):
 *  - Average stack when the money bubble bursts: roughly 50 BB in the WSOP
 *    Main Event's very slow structure; 20–40 BB in typical mid-speed events;
 *    10–25 BB in turbos.
 *  - Play slows near the bubble (players tighten up, hand-for-hand), so the
 *    elimination rate per table-hand drops just before the money, then jumps
 *    once it bursts as short stacks who were waiting finally shove.
 *  - Deep early levels see few eliminations.
 */
import { averageStack, completeRound, createTournament, currentLevel, type TournamentConfig } from "./field";

export interface RealismStats {
  /** Average stack in big blinds when the bubble burst. */
  avgBBAtBubble: number;
  /** Eliminations per table per hand: approaching the bubble (2× to 1.15× paid). */
  approachRate: number;
  /** …on the bubble itself (last 15% before the money). */
  bubbleRate: number;
  /** …in the first hands after the bubble bursts. */
  burstRate: number;
  /** Share of the field eliminated in the first two blind levels. */
  earlyBustShare: number;
  hands: number;
}

export function measure(config: Omit<TournamentConfig, "seed">, seed: string, maxRounds = 6000): RealismStats {
  let t = createTournament({ ...config, seed });
  const paid = t.prizes.length;
  const field = config.field;
  const acc = { approach: [0, 0], bubble: [0, 0], burst: [0, 0] };
  let avgBBAtBubble = 0;
  let earlyBusts = 0;
  let burstRounds = 0;
  while (!t.finished && t.round < maxRounds) {
    const before = t.remaining;
    const tables = Math.max(1, t.tables.length);
    const level = currentLevel(t).level;
    t = completeRound(t, null);
    const rate = (before - t.remaining) / tables;
    if (level <= 2) earlyBusts += before - t.remaining;
    const bubbleZone = paid + Math.max(2, Math.round(paid * 0.15));
    if (before > bubbleZone && before <= paid * 2) {
      acc.approach[0] += rate;
      acc.approach[1]++;
    } else if (before > paid && before <= bubbleZone) {
      acc.bubble[0] += rate;
      acc.bubble[1]++;
    } else if (before <= paid && burstRounds < 15) {
      acc.burst[0] += rate;
      acc.burst[1]++;
      burstRounds++;
    }
    if (!avgBBAtBubble && t.remaining <= paid) avgBBAtBubble = averageStack(t) / currentLevel(t).bb;
  }
  const r = (a: number[]) => (a[1] ? a[0] / a[1] : 0);
  return {
    avgBBAtBubble,
    approachRate: r(acc.approach),
    bubbleRate: r(acc.bubble),
    burstRate: r(acc.burst),
    earlyBustShare: earlyBusts / field,
    hands: t.round,
  };
}

export function measureMany(config: Omit<TournamentConfig, "seed">, seeds: string[]): RealismStats {
  const all = seeds.map((s) => measure(config, s));
  const mean = (k: keyof RealismStats) => all.reduce((a, x) => a + x[k], 0) / all.length;
  return {
    avgBBAtBubble: mean("avgBBAtBubble"),
    approachRate: mean("approachRate"),
    bubbleRate: mean("bubbleRate"),
    burstRate: mean("burstRate"),
    earlyBustShare: mean("earlyBustShare"),
    hands: mean("hands"),
  };
}
