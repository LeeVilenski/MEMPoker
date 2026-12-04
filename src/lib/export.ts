/**
 * Session export: a readable text file (for pasting into Claude or another
 * AI for analysis) and a JSON file with the full data.
 *
 * The match seed is only included once the match is over, because it would
 * reveal the cards of hands not yet played.
 */
import type { HandReview } from "@/ai/coach";
import { VERDICT_LABELS } from "@/ai/coach";
import { prettyCard } from "@/engine/cards";
import { describeEntry } from "@/engine/describe";
import type { MatchState } from "@/engine/match";
import type { HandState } from "@/engine/types";

export interface ExportInput {
  match: MatchState;
  heroId: string;
  /** Bot reasoning per hand number, keyed by log index. */
  botReasons: Record<number, Record<number, string>>;
  reviews: Record<number, HandReview>;
  seedRevealed: boolean;
  /** Optional lines describing the opponents (e.g. names and styles). */
  opponents?: string[];
  /** Rebuys per player id. */
  rebuys?: Record<string, number>;
  /** Extra lines for the header (e.g. tournament format and result). */
  header?: string[];
}

function heroStats(hands: HandState[], heroId: string) {
  let vpip = 0;
  let pfr = 0;
  let net = 0;
  let showdowns = 0;
  for (const h of hands) {
    const pre = h.log.filter((e) => e.kind === "action" && e.street === "preflop" && e.playerId === heroId);
    if (pre.some((e) => e.kind === "action" && (e.action === "call" || e.action === "raise"))) vpip++;
    if (pre.some((e) => e.kind === "action" && e.action === "raise")) pfr++;
    net += h.result?.net[heroId] ?? 0;
    if (h.result?.wentToShowdown && !h.players.find((p) => p.id === heroId)!.folded) showdowns++;
  }
  return { vpip, pfr, net, showdowns };
}

export function exportText({ match, heroId, botReasons, reviews, seedRevealed, opponents, rebuys, header }: ExportInput): string {
  const hands = match.hands;
  const bb = match.bigBlind;
  const st = heroStats(hands, heroId);
  const n = Math.max(1, hands.length);
  const verdictCounts: Record<string, number> = {};
  for (const r of Object.values(reviews)) for (const d of r.decisions) verdictCounts[d.verdict] = (verdictCounts[d.verdict] ?? 0) + 1;

  const out: string[] = [];
  out.push("MEMPoker hand history export");
  out.push("No-Limit Hold'em. Opponent hole cards are only shown where they reached showdown.");
  out.push("'Coach' notes judge each of my decisions using only what I could see at the time.");
  out.push("");
  out.push(`Exported: ${new Date().toISOString()}`);
  for (const line of header ?? []) out.push(line);
  out.push(`Blinds: ${match.smallBlind}/${bb} · Players: ${match.seats.length}`);
  out.push(`Hands played: ${hands.length}`);
  out.push(
    `My stats: net ${st.net >= 0 ? "+" : ""}${st.net} chips (${(st.net / bb).toFixed(1)} BB) · VPIP ${Math.round((st.vpip / n) * 100)}% · PFR ${Math.round((st.pfr / n) * 100)}% · went to showdown ${st.showdowns}`,
  );
  out.push(`Coach verdicts on my decisions: ${Object.entries(verdictCounts).map(([k, v]) => `${VERDICT_LABELS[k as keyof typeof VERDICT_LABELS]} ${v}`).join(", ") || "-"}`);
  if (seedRevealed || match.isOver) out.push(`Deck seed (for verification): ${match.seed}`);
  if (opponents?.length) out.push(`Opponents: ${opponents.join("; ")}`);
  if (rebuys?.[heroId]) out.push(`My rebuys: ${rebuys[heroId]}`);

  for (const h of hands) {
    const me = h.players.find((p) => p.id === heroId)!;
    const btn = h.players[h.config.buttonIndex];
    const net = h.result?.net[heroId] ?? 0;
    const review = reviews[h.config.handNumber];
    const reasons = botReasons[h.config.handNumber] ?? {};
    const coachAt = new Map(review?.decisions.map((d) => [d.logIndex, d]) ?? []);

    out.push("");
    out.push(`=== Hand #${h.config.handNumber} · Button: ${btn.name} · Result for me: ${net >= 0 ? "+" : ""}${net} ===`);
    out.push(`Seats: ${h.players.map((p) => `${p.name} (${p.position}) ${p.startingStack}`).join(" · ")}`);
    out.push(`My cards: ${me.holeCards.map(prettyCard).join(" ")} (I am ${me.position})`);
    h.log.forEach((e, i) => {
      out.push(`${e.kind === "street" ? "" : "  "}${describeEntry(e, h)}`);
      const c = coachAt.get(i);
      if (c) out.push(`      Coach [${VERDICT_LABELS[c.verdict]}${c.verdict === "good" ? "" : `, best: ${c.best}`}]: ${c.note}`);
      if (reasons[i]) out.push(`      Bot's reasoning: ${reasons[i]}`);
    });
    if (review) out.push(`Coach summary: ${review.summary}`);
  }
  out.push("");
  return out.join("\n");
}

export function exportJson({ match, heroId, botReasons, reviews, seedRevealed }: ExportInput): string {
  const hands = match.hands.map((h) => {
    const { deck: _d, initialDeck: _i, config, ...rest } = h;
    const shownAtShowdown = new Set(
      h.log
        .filter((entry) => entry.kind === "showdown")
        .map((entry) => (entry as { playerId: string }).playerId),
    );
    const publicPlayers = h.players.map((player) =>
      player.id === heroId || shownAtShowdown.has(player.id)
        ? player
        : { ...player, holeCards: [] },
    );
    return {
      ...rest,
      players: publicPlayers,
      config: { ...config, matchSeed: undefined },
      botReasoning: botReasons[h.config.handNumber] ?? {},
      coach: reviews[h.config.handNumber]
        ? {
            summary: reviews[h.config.handNumber].summary,
            decisions: reviews[h.config.handNumber].decisions.map(({ thought, ...d }) => ({
              ...d,
              equity: thought.equity,
              potOdds: thought.potOdds,
              options: thought.options.map((o) => ({ label: o.label, ev: Math.round(o.ev * 10) / 10, foldEquity: o.foldEquity })),
              opponentRange: thought.reads.map((r) => ({ name: r.name, width: r.width, breakdown: r.breakdown })),
            })),
          }
        : null,
    };
  });
  return JSON.stringify(
    {
      app: "MEMPoker",
      version: 1,
      exportedAt: new Date().toISOString(),
      heroId,
      blinds: { small: match.smallBlind, big: match.bigBlind },
      seed: seedRevealed || match.isOver ? match.seed : null,
      stats: heroStats(match.hands, heroId),
      hands,
    },
    null,
    2,
  );
}

export function download(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * One hand with its coaching, as readable text: the action, each coach card,
 * and the coach's detailed working, ready to paste somewhere to ask about it.
 */
export function exportHandText(h: HandState, heroId: string, review?: HandReview, title?: string): string {
  const me = h.players.find((p) => p.id === heroId)!;
  const net = h.result?.net[heroId] ?? 0;
  const coachAt = new Map(review?.decisions.map((d) => [d.logIndex, d]) ?? []);
  const out: string[] = [];
  out.push(`MEMPoker · ${title ? `${title} · ` : ""}Hand #${h.config.handNumber}`);
  out.push("No-Limit Hold'em. The coach judges each of my decisions using only what I could see at the time.");
  out.push("");
  out.push(`Blinds: ${h.config.smallBlind}/${h.config.bigBlind}${h.config.ante ? ` · ante ${h.config.ante}` : ""}`);
  out.push(`Seats: ${h.players.map((p) => `${p.id === heroId ? "Me" : p.name} (${p.position}) ${p.startingStack.toLocaleString()}`).join(" · ")}`);
  out.push(`My cards: ${me.holeCards.map(prettyCard).join(" ")} (I am ${me.position})`);
  if (h.board.length) out.push(`Board: ${h.board.map(prettyCard).join(" ")}`);
  out.push(`Result for me: ${net >= 0 ? "+" : ""}${net.toLocaleString()}`);
  out.push("");
  out.push("--- The hand ---");
  h.log.forEach((e, i) => {
    out.push(`${e.kind === "street" ? "" : "  "}${describeEntry(e, h)}`);
    const d = coachAt.get(i);
    if (!d) return;
    const c = d.coaching;
    out.push(`      COACH: ${VERDICT_LABELS[d.verdict]}${d.verdict === "good" ? "" : ` (better: ${d.best})`}`);
    if (c) {
      out.push(`      ${c.headline}`);
      out.push(`      The table: ${c.table}`);
      out.push(`      My hand: ${c.you}`);
      if (c.strength) out.push(`      How strong: ${c.strength}`);
      if (c.price) out.push(`      The price: ${c.price}`);
      if (c.why) out.push(`      Why: ${c.why}`);
      if (c.image) out.push(`      How I look: ${c.image}`);
      if (c.maths) out.push(`      The maths: ${c.maths}`);
      out.push(`      Next time: ${c.tip}`);
    }
    out.push(`      Coach's detailed working: ${d.note}`);
    out.push("");
  });
  if (review) {
    out.push("--- Coach summary ---");
    out.push(review.plainSummary ?? review.summary);
  }
  if (review?.ranges?.length) {
    out.push("");
    out.push("--- What their betting said (likely ranges) ---");
    for (const r of review.ranges) {
      out.push(r.isYou ? "You, as the others saw you (they can't see your cards):" : `${r.name} (${r.position}):`);
      for (const st of r.steps) out.push(`  ${st.action}: ${st.summary}`);
    }
  }
  out.push("");
  return out.join("\n");
}
