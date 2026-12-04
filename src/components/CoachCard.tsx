"use client";

import type { DecisionReview } from "@/ai/coach";
import type { LadderRung } from "@/ai/handVsRange";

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

/** Red for hearts and diamonds, so example hands read like real cards. */
export function Cards({ text }: { text: string }) {
  const parts = text.split(/((?:10|[2-9AKQJ])[♣♦♥♠])/g);
  return (
    <>
      {parts.map((p, i) =>
        /[♣♦♥♠]$/.test(p) && p.length <= 3 ? (
          // U+FE0E asks for the text glyph, so ♥ doesn't turn into an emoji heart.
          <span key={i} className={/[♥♦]$/.test(p) ? "cc-red" : undefined}>{p}{"\uFE0E"}</span>
        ) : p,
      )}
    </>
  );
}

/**
 * Where your hand sits among the hands they'd play this way: best hands at
 * the top, a bar for how much of their range is on each rung, and your rung
 * marked. Rungs above yours beat you; rungs below, you beat (mostly: a better
 * kicker on the same rung can still win).
 */
export function HandLadder({ name, rungs }: { name: string; rungs: LadderRung[] }) {
  const youAt = rungs.findIndex((r) => r.you);
  return (
    <div className="cc-ladder" role="table" aria-label={`Your hand against ${name}'s likely hands`}>
      {rungs.map((r, i) => {
        const side = i < youAt ? "above" : i > youAt ? "below" : "you";
        const pct = Math.round(r.share * 100);
        return (
          <div key={r.key} className={`cc-rung ${side}`} role="row">
            <span className="cc-rung-label" role="cell">
              {r.you && <b className="cc-you">YOU ▸ </b>}
              {r.label}
            </span>
            <span className="cc-rung-bar" role="cell" aria-label={`${pct < 1 && r.share > 0 ? "under 1" : pct}% of their hands`}>
              <i style={{ width: `${Math.max(r.share > 0 ? 2 : 0, pct)}%` }} />
            </span>
            <span className="cc-rung-ex" role="cell"><Cards text={r.examples.slice(0, 2).join(" ")} /></span>
          </div>
        );
      })}
      <p className="cc-ladder-key">Bars: how many of {name}&apos;s likely hands are on each rung. Above you beats you; below you, you beat.</p>
    </div>
  );
}

/**
 * One decision explained in plain words: verdict, how strong your hand was
 * against theirs, what they likely had, the price, why the best play is best,
 * and a tip. The numbers stay folded away under "Show the maths".
 * `compact`: the short version for the table screen.
 */
export function CoachCard({ d, showStreet = false, compact = false }: { d: DecisionReview; showStreet?: boolean; compact?: boolean }) {
  const c = d.coaching;
  if (!c) return <p className="coach-card-fallback">{d.plain ?? d.note}</p>;
  // Before the flop the decision is mostly about your cards: show them first.
  const handFirst = c.focus === "hand";
  const row = (icon: string, label: string, body: string | undefined, className = "") =>
    body ? (
      <div className={className}>
        <dt><span aria-hidden="true">{icon}</span> {label}</dt>
        <dd><Cards text={body} /></dd>
      </div>
    ) : null;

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
        {compact ? (
          <>
            {handFirst ? row("🃏", "Your hand", c.you) : c.strength ? row("📊", "How strong?", c.strength, "cc-strength") : row("👀", "What they have", c.table)}
            {row("❓", "Why", c.why, "cc-why")}
          </>
        ) : (
          <>
            {handFirst && row("🃏", "Your hand", c.you)}
            {row("📊", "How strong?", c.strength, "cc-strength")}
            {!handFirst && row("🃏", "Your hand", c.you)}
            {row("👀", "What they have", c.table)}
            {row("💰", "The price", c.price)}
            {row("❓", "Why", c.why, "cc-why")}
            {row("🎭", "How you look", c.image, "cc-image")}
          </>
        )}
        {row("💡", "Next time", c.tip, "cc-tip")}
      </dl>
      {!compact && c.ladder && (
        <details className="cc-more">
          <summary>See where your hand ranks</summary>
          <HandLadder name={c.ladder.name} rungs={c.ladder.rungs} />
        </details>
      )}
      {c.maths && (
        <details className="cc-more cc-maths">
          <summary>Show the maths</summary>
          <p>{c.maths}</p>
        </details>
      )}
    </div>
  );
}
