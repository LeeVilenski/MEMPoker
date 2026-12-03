"use client";

import type { DecisionReview } from "@/ai/coach";

const ICON: Record<DecisionReview["verdict"], string> = {
  good: "✓",
  close: "≈",
  "small-mistake": "!",
  mistake: "✗",
};

const STREET: Record<string, string> = {
  preflop: "Before the flop",
  flop: "On the flop",
  turn: "On the turn",
  river: "On the river",
};

/** One decision explained in plain words: verdict, the table, your hand, and a tip. */
export function CoachCard({ d, showStreet = false }: { d: DecisionReview; showStreet?: boolean }) {
  const c = d.coaching;
  if (!c) return <p className="coach-card-fallback">{d.plain ?? d.note}</p>;
  return (
    <div className={`coach-card ${d.verdict}`}>
      <div className="cc-head">
        <span className="cc-icon" aria-hidden="true">{ICON[d.verdict]}</span>
        <div>
          {showStreet && <small className="cc-when">{STREET[d.street] ?? d.street} · you chose {d.took}</small>}
          <b className="cc-headline">{c.headline}</b>
        </div>
      </div>
      <dl className="cc-rows">
        <div>
          <dt><span aria-hidden="true">👀</span> The table</dt>
          <dd>{c.table}</dd>
        </div>
        <div>
          <dt><span aria-hidden="true">🃏</span> Your hand</dt>
          <dd>{c.you}</dd>
        </div>
        <div className="cc-tip">
          <dt><span aria-hidden="true">💡</span> Next time</dt>
          <dd>{c.tip}</dd>
        </div>
      </dl>
    </div>
  );
}
