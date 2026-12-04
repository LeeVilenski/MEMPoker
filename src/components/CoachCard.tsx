"use client";

import type { DecisionReview } from "@/ai/coach";
import type React from "react";
import { GLOSSARY_PATTERN } from "@/ai/glossary";
import type { LadderRung } from "@/ai/handVsRange";
import { Term } from "./Term";
import { conceptOf, LESSONS } from "@/ai/lessons";
import { LessonBox } from "./LessonBox";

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

const CARD = /((?:10|[2-9AKQJ])[♣♦♥♠])/g;

/** Red for hearts and diamonds, so example hands read like real cards. */
function CardText({ text, k }: { text: string; k: string }) {
  return (
    <>
      {text.split(CARD).map((p, i) =>
        /[♣♦♥♠]$/.test(p) && p.length <= 3 ? (
          // U+FE0E asks for the text glyph, so ♥ doesn't turn into an emoji heart.
          <span key={`${k}-${i}`} className={/[♥♦]$/.test(p) ? "cc-red" : undefined}>{p}{"\uFE0E"}</span>
        ) : p,
      )}
    </>
  );
}

/**
 * Coach text: coloured card symbols, and the first mention of each poker
 * term (value bet, outs, pot odds…) is tappable for its meaning.
 * `terms={false}` for text that shouldn't carry links.
 */
export function Cards({ text, terms = true }: { text: string; terms?: boolean }) {
  if (!terms) return <CardText text={text} k="t" />;
  const out: React.ReactNode[] = [];
  const seen = new Set<string>();
  let last = 0;
  const re = new RegExp(GLOSSARY_PATTERN.source, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const key = m[1].toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (m.index > last) out.push(<CardText key={`c${last}`} text={text.slice(last, m.index)} k={`c${last}`} />);
    out.push(<Term key={`t${m.index}`} word={m[0]} entryTerm={key} />);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(<CardText key={`c${last}`} text={text.slice(last)} k={`c${last}`} />);
  return <>{out}</>;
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
            <span className="cc-rung-ex" role="cell"><Cards text={r.examples.slice(0, 2).join(" ")} terms={false} /></span>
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
      {(() => {
        const concept = d.concept ?? conceptOf(d);
        return concept ? <LessonBox lesson={LESSONS[concept]} /> : null;
      })()}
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
