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

/**
 * One decision explained in plain words: verdict, the table, your hand, how you look to them, and a tip.
 * `compact`: one fewer line for the table screen: the opponent line before the flop, otherwise "your hand".
 */
export function CoachCard({ d, showStreet = false, compact = false }: { d: DecisionReview; showStreet?: boolean; compact?: boolean }) {
  const c = d.coaching;
  if (!c) return <p className="coach-card-fallback">{d.plain ?? d.note}</p>;
  // Before the flop the decision is mostly about your cards: show them first, and keep them on the compact card.
  const handFirst = c.focus === "hand";
  const handRow = (
    <div>
      <dt><span aria-hidden="true">🃏</span> Your hand</dt>
      <dd>{c.you}</dd>
    </div>
  );
  return (
    <div className={`coach-card ${d.verdict} ${compact ? "compact" : ""}`}>
      <div className="cc-head">
        <span className="cc-icon" aria-hidden="true">{ICON[d.verdict]}</span>
        <div>
          {showStreet && <small className="cc-when">{STREET[d.street] ?? d.street} · you chose {d.took}</small>}
          <b className="cc-headline">{c.headline}</b>
        </div>
      </div>
      <dl className="cc-rows">
        {handFirst && handRow}
        {!(compact && handFirst) && (
          <div>
            <dt><span aria-hidden="true">👀</span> What to notice</dt>
            <dd>{c.table}</dd>
          </div>
        )}
        {!handFirst && !compact && handRow}
        {c.why && (
          <div className="cc-why">
            <dt><span aria-hidden="true">🧠</span> Why this choice?</dt>
            <dd>{c.why}</dd>
          </div>
        )}
        {c.image && !compact && (
          <div className="cc-image">
            <dt><span aria-hidden="true">🎭</span> How you look</dt>
            <dd>{c.image}</dd>
          </div>
        )}
        {c.maths && (
          <div className="cc-maths">
            <details>
              <summary>Show the poker maths</summary>
              <p>{c.maths}</p>
            </details>
          </div>
        )}
        <div className="cc-tip">
          <dt><span aria-hidden="true">💡</span> Next time</dt>
          <dd>{c.tip}</dd>
        </div>
      </dl>
    </div>
  );
}
