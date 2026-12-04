"use client";

import type { HandAssist, HelperMode } from "@/ai/assist";
import { Cards, HandLadder } from "./CoachCard";

const MODES: { value: HelperMode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "strength", label: "Strength" },
  { value: "suggest", label: "+ Suggestion" },
];

/** Switch between no help, hand strength only, and strength plus the coach's suggestion. */
export function HelperToggle({ mode, onChange }: { mode: HelperMode; onChange: (m: HelperMode) => void }) {
  return (
    <div className="helper-toggle" role="group" aria-label="Hand helper">
      {MODES.map((m) => (
        <button key={m.value} className={`small ${mode === m.value ? "on" : ""}`} aria-pressed={mode === m.value} onClick={() => onChange(m.value)}>
          {m.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Shown on your turn: how strong your hand is against what the others likely
 * have, what calling costs, and, in suggestion mode, the coach's play and why.
 * Built only from what you can see at the table.
 */
export function HandHelper({ mode, assist, onMode }: { mode: HelperMode; assist: HandAssist | null; onMode: (m: HelperMode) => void }) {
  // Keep it short on the table: the first sentence of the strength line up top, the rest folded away.
  const sentences = assist?.strength?.match(/[^.]+\.(?=\s|$)/g) ?? [];
  const headline = sentences[0]?.trim();
  const rest = sentences.slice(1).join(" ").trim();
  // A tag only when it adds something ("Value bet"), not "Fold" next to "Fold".
  const p = assist?.suggestion?.purpose;
  const pill = p && !["fold", "good-price", "bad-price"].includes(p.purpose) ? p.label : undefined;
  return (
    <section className={`hand-helper ${mode}`} aria-live="polite">
      <div className="hh-head">
        <b><span aria-hidden="true">🧭</span> Hand helper</b>
        <HelperToggle mode={mode} onChange={onMode} />
      </div>
      {mode !== "off" && !assist && <p className="muted tiny hh-wait">Working out your hand…</p>}
      {mode !== "off" && assist && (
        <>
          <p className="hh-you"><Cards text={assist.you} /></p>
          {headline && <p className="hh-strength"><span aria-hidden="true">📊 </span><Cards text={headline} /></p>}
          {assist.price && <p className="hh-price"><span aria-hidden="true">💰 </span>{assist.price}</p>}
          {assist.suggestion && (
            <div className="hh-suggest">
              <div>
                <span className="hh-suggest-label">Coach would</span> <b>{assist.suggestion.label}</b>
                {pill && <span className="hh-purpose">{pill}</span>}
              </div>
              {assist.suggestion.sizing && <p className="hh-sizing"><span aria-hidden="true">💰 </span>{assist.suggestion.sizing}</p>}
              {assist.suggestion.why && <p><Cards text={assist.suggestion.why} /></p>}
              {assist.suggestion.alsoFine && <p className="muted tiny">{assist.suggestion.alsoFine}</p>}
            </div>
          )}
          {(rest || assist.table || assist.ladder) && (
            <details className="cc-more">
              <summary>More about their hands</summary>
              {rest && <p><Cards text={rest} /></p>}
              {assist.table && <p><Cards text={assist.table} /></p>}
              {assist.ladder && <HandLadder name={assist.ladder.name} rungs={assist.ladder.rungs} />}
            </details>
          )}
        </>
      )}
    </section>
  );
}
