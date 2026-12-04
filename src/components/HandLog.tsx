"use client";

import { VERDICT_LABELS, type HandReview } from "@/ai/coach";
import type { Thought } from "@/ai/rangeBot";
import { describeEntry } from "@/engine/describe";
import { CoachCard } from "./CoachCard";
import type { HandState } from "@/engine/types";
import { CardView } from "./CardView";
import { evaluate } from "@/engine/evaluator";

const STREET_NAME: Record<string, string> = { preflop: "preflop", flop: "on the flop", turn: "on the turn", river: "on the river" };

/** After the hand: every player's hole cards, how far they got and what they ended with. */
function Holdings({ h, heroId }: { h: HandState; heroId?: string }) {
  const foldedOn = new Map<string, string>();
  for (const e of h.log) if (e.kind === "action" && e.action === "fold") foldedOn.set(e.playerId, e.street);
  return (
    <div className="holdings">
      <div className="holdings-title">Who had what</div>
      {h.players.filter((p) => p.holeCards.length).map((p) => {
        const net = h.result?.net[p.id] ?? 0;
        const folded = foldedOn.get(p.id);
        let made = "";
        if (h.board.length >= 3) {
          try { made = evaluate([...p.holeCards, ...h.board]).description; } catch { made = ""; }
        }
        const status = folded ? `folded ${STREET_NAME[folded] ?? folded}` : net > 0 ? `won ${net}` : net === 0 ? "split the pot" : "lost at showdown";
        return (
          <div key={p.id} className={`holding ${folded ? "folded" : ""} ${net > 0 ? "won" : ""} ${p.id === heroId ? "hero" : ""}`}>
            <span className="holding-name">{p.name}</span>
            <span className="holding-cards">{p.holeCards.map((c) => <CardView key={c} card={c} size="sm" />)}</span>
            <span className="holding-status">
              {status}
              {made && <> · {folded ? "would have had" : "had"} {made.toLowerCase()}</>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export function CoachNote({ verdict, best, note }: { verdict: keyof typeof VERDICT_LABELS; best: string; note: string }) {
  return (
    <div className={`coach ${verdict}`}>
      <span className="verdict">{VERDICT_LABELS[verdict]}</span>
      {verdict !== "good" && <span className="best"> · better: {best.replace(/^Raise to /, "Raise to ").replace(/^Bet /, "Bet ")}</span>}
      <div>{note}</div>
    </div>
  );
}

export function HandLog({
  h,
  thoughts,
  review,
  simple = false,
  heroId,
}: {
  h: HandState;
  heroId?: string;
  thoughts: Record<number, Thought>;
  review?: HandReview;
  simple?: boolean;
}) {
  const coachAt = new Map(review?.decisions.map((d) => [d.logIndex, d]) ?? []);
  const holeOf = (id: string) => h.players.find((p) => p.id === id)?.holeCards ?? [];
  return (
    <>
    {h.isComplete && <Holdings h={h} heroId={heroId} />}
    <ol>
      {h.log.map((e, i) => {
        const c = coachAt.get(i);
        const t = thoughts[i];
        return (
          <li key={i} className={e.kind === "street" ? "street" : ""}>
            {describeEntry(e, h, simple)}
            {c && (simple && c.coaching ? <CoachCard d={c} /> : <CoachNote verdict={c.verdict} best={c.best} note={c.note} />)}
            {t && (
              <div className="why">
                {"playerId" in e && (
                  <span className="why-cards" title={t.myHand || undefined}>
                    {holeOf(e.playerId).map((c) => <CardView key={c} card={c} size="sm" />)}
                    {t.myHand && t.street !== "preflop" && <span className="why-hand">{t.myHand}</span>}
                  </span>
                )}
                🤖 {simple && t.plain ? t.plain : t.summary}
              </div>
            )}
          </li>
        );
      })}
    </ol>
    </>
  );
}
