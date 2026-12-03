"use client";

import { useMemo, useState } from "react";
import { VERDICT_LABELS, type DecisionReview, type HandReview } from "@/ai/coach";
import type { Thought } from "@/ai/rangeBot";
import { describeEntry } from "@/engine/describe";
import { applyAction, potSize, startHand } from "@/engine/game";
import type { HandState, LogEntry, PlayerAction } from "@/engine/types";
import type { SeatInfo } from "@/game/session";
import { Table } from "./Table";

type ActionEntry = Extract<LogEntry, { kind: "action" }>;

interface Step {
  logIndex: number;
  state: HandState;
  entry?: ActionEntry;
}

function toAction(e: ActionEntry): PlayerAction {
  if (e.action === "bet" || e.action === "raise") return { type: e.action, to: e.to };
  return { type: e.action } as PlayerAction;
}

/** Rebuild the table as it was before every action. */
function buildSteps(hand: HandState): Step[] {
  let s = startHand(hand.config, { deck: hand.initialDeck });
  const steps: Step[] = [];
  hand.log.forEach((e, i) => {
    if (e.kind !== "action") return;
    steps.push({ logIndex: i, state: s, entry: e });
    s = applyAction(s, toAction(e));
  });
  steps.push({ logIndex: hand.log.length, state: hand });
  return steps;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

function Bar({ value, marker, tone = "" }: { value: number; marker?: number; tone?: string }) {
  return (
    <div className="bar">
      <div className={`bar-fill ${tone}`} style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
      {marker !== undefined && <div className="bar-marker" style={{ left: `${Math.min(1, marker) * 100}%` }} />}
    </div>
  );
}

function ThoughtView({ t, coach, took, bare = false }: { t: Thought; coach?: DecisionReview; took: string; bare?: boolean }) {
  const bestEv = t.options.length ? Math.max(...t.options.map((o) => o.ev)) : 0;
  const scale = Math.max(1, ...t.options.map((o) => Math.abs(o.ev)));
  return (
    <div className="thought">
      {!bare && coach && (
        <div className={`coach ${coach.verdict}`}>
          <span className="verdict">{VERDICT_LABELS[coach.verdict]}</span>
          {coach.verdict !== "good" && <span className="best"> · better: {coach.best}</span>}
          <div>{coach.note}</div>
        </div>
      )}
      {!bare && !coach && <p className="why">🤖 {t.summary}</p>}

      <h4>
        Hand: {t.myCards} {t.myHand ? `· ${t.myHand}` : ""} {t.street !== "preflop" && (t.inPosition ? "· in position" : "· out of position")}
      </h4>

      {t.chart && (
        <div className="metric">
          <div className="metric-label">
            Hand strength: top {Math.max(1, Math.round((1 - t.chart.strength) * 100))}% · opening range from {t.chart.position}: {pct(t.chart.width)}
          </div>
          <Bar value={t.chart.strength} marker={1 - t.chart.width} tone={t.chart.strength >= 1 - t.chart.width ? "good" : "bad"} />
          <div className="muted tiny">Bar = hand strength; line = where the opening range starts.</div>
        </div>
      )}

      {(t.reads.some((r) => r.steps.length) ? t.reads.filter((r) => r.steps.length) : t.reads.slice(0, 1)).map((r) => (
        <div key={r.name} className="read">
          <h4>
            {r.name === "You" ? "Your" : `${r.name}'s`} likely range ({r.position}) · about {pct(r.width)} of hands
          </h4>
          {r.breakdown.map((b) => (
            <div key={b.label} className="metric small">
              <div className="metric-label">
                {b.label} <span className="muted">{pct(b.share)}</span>
              </div>
              <Bar value={b.share} />
            </div>
          ))}
          {r.steps.length > 0 && (
            <ul className="steps">
              {r.steps.map((s, i) => (
                <li key={i}>
                  {s.text} → {pct(s.width)} of hands
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}

      {t.equity !== undefined && (
        <div className="metric">
          <div className="metric-label">
            Equity vs that range: <b>{pct(t.equity)}</b>
            {t.potOdds !== undefined && <> · needed to call: <b>{pct(t.potOdds)}</b></>}
          </div>
          <Bar value={t.equity} marker={t.potOdds} tone={t.potOdds === undefined || t.equity >= t.potOdds ? "good" : "bad"} />
        </div>
      )}

      {t.options.length > 0 && (
        <div className="options">
          <h4>Options (estimated EV in chips)</h4>
          {t.options.map((o) => (
            <div key={o.label} className={`opt ${o.ev === bestEv ? "best" : ""}`}>
              <div className="opt-head">
                <span>
                  {o.label === took ? "▶ " : ""}
                  {o.label}
                  {o.ev === bestEv ? " ★" : ""}
                </span>
                <span>{o.ev >= 0 ? "+" : ""}{o.ev.toFixed(1)}</span>
              </div>
              <div className="ev-bar">
                <div className={`ev-fill ${o.ev >= 0 ? "pos" : "neg"}`} style={{ width: `${(Math.abs(o.ev) / scale) * 50}%`, [o.ev >= 0 ? "left" : "right"]: "50%" }} />
              </div>
              {o.foldEquity !== undefined && (
                <div className="muted tiny">
                  folds {pct(o.foldEquity)} · equity when called {pct(o.equityWhenCalled ?? 0)}
                </div>
              )}
            </div>
          ))}
          <div className="muted tiny">▶ = what was done · ★ = highest estimated EV</div>
        </div>
      )}
    </div>
  );
}

export function ReviewViewer({
  hand,
  heroId,
  seats,
  thoughts,
  review,
  onClose,
  simple = false,
}: {
  hand: HandState;
  heroId: string;
  seats: SeatInfo[];
  thoughts: Record<number, Thought>;
  review?: HandReview;
  onClose: () => void;
  simple?: boolean;
}) {
  const [showMaths, setShowMaths] = useState(!simple);
  const allSteps = useMemo(() => buildSteps(hand), [hand]);
  const [mineOnly, setMineOnly] = useState(true);
  const [revealAll, setRevealAll] = useState(false);
  const steps = mineOnly ? allSteps.filter((s) => !s.entry || s.entry.playerId === heroId) : allSteps;
  const [idx, setIdx] = useState(0);
  const step = steps[Math.min(idx, steps.length - 1)];
  const coach = review?.decisions.find((d) => d.logIndex === step.logIndex);
  const thought = coach?.thought ?? thoughts[step.logIndex];
  const shown = new Set(hand.log.filter((e) => e.kind === "showdown").map((e) => (e as { playerId: string }).playerId));
  const isFinal = !step.entry;
  const actor = step.entry ? hand.players.find((p) => p.id === step.entry!.playerId) : null;
  const took = step.entry ? describeEntry(step.entry, hand) : "";
  const tookLabel = (() => {
    const e = step.entry;
    if (!e) return "";
    if (e.action === "call") return `Call ${e.amount}`;
    if (e.action === "bet") return `Bet ${e.to}`;
    if (e.action === "raise") return `Raise to ${e.to}`;
    return e.action[0].toUpperCase() + e.action.slice(1);
  })();
  const goodCount = review?.decisions.filter((d) => d.verdict === "good").length ?? 0;
  const improveCount = review?.decisions.filter((d) => d.verdict === "mistake" || d.verdict === "small-mistake").length ?? 0;
  const biggest = review?.decisions.filter((d) => d.verdict === "mistake" || d.verdict === "small-mistake").sort((a, b) => b.evLoss - a.evLoss)[0];

  return (
    <div className="viewer">
      <div className="viewer-head">
        <button className="small ghost" onClick={onClose}>
          ← Back
        </button>
        <span>
          Hand #{hand.config.handNumber} · step {Math.min(idx, steps.length - 1) + 1}/{steps.length}
        </span>
      </div>

      <div className="viewer-toggles">
        <label>
          <input type="checkbox" checked={mineOnly} onChange={(e) => { setMineOnly(e.target.checked); setIdx(0); }} /> Only my decisions
        </label>
        <label>
          <input type="checkbox" checked={revealAll} onChange={(e) => setRevealAll(e.target.checked)} /> Show everyone&apos;s cards
        </label>
      </div>

      {review && (
        <section className="review-overview" aria-label="Hand coaching summary">
          <div className="review-overview-head">
            <b>Your decisions</b>
            <span>{goodCount} good · {improveCount} to work on · {review.decisions.length} reviewed</span>
          </div>
          <p>{simple && review.plainSummary ? review.plainSummary : review.summary}</p>
          {biggest && (
            <div className="focus-line">
              <b>Biggest opportunity:</b> {biggest.street} — {biggest.took} rather than {biggest.best}.
            </div>
          )}
        </section>
      )}

      <Table
        hand={step.state}
        heroId={heroId}
        seats={seats}
        reveal={(id) => revealAll || (isFinal && shown.has(id))}
        highlightId={actor?.id ?? null}
        simple={simple}
      />

      <div className="row stepper">
        <button className="small" disabled={idx === 0} onClick={() => setIdx((i) => Math.max(0, i - 1))}>
          ◀ Prev
        </button>
        <button className="small" disabled={idx >= steps.length - 1} onClick={() => setIdx((i) => Math.min(steps.length - 1, i + 1))}>
          Next ▶
        </button>
      </div>
      <input type="range" min={0} max={steps.length - 1} value={Math.min(idx, steps.length - 1)} onChange={(e) => setIdx(Number(e.target.value))} aria-label="Step" />

      <div className="viewer-body">
        {isFinal ? (
          <>
            <h3>Result</h3>
            <ul className="steps">
              {hand.log
                .filter((e) => e.kind === "showdown" || e.kind === "award" || e.kind === "uncalled")
                .map((e, i) => (
                  <li key={i}>{describeEntry(e, hand)}</li>
                ))}
            </ul>
            {review && <p className="coach-summary">🎓 {simple && review.plainSummary ? review.plainSummary : review.summary}</p>}
          </>
        ) : (
          <>
            <h3>
              {step.entry!.street[0].toUpperCase() + step.entry!.street.slice(1)} · pot {potSize(step.state)}
            </h3>
            <p className="took">{step.entry ? describeEntry(step.entry, hand, simple) : took}</p>
            {thought && simple && (
              <>
                {coach ? (
                  <div className={`coach ${coach.verdict}`}>
                    <span className="verdict">Coach's verdict: {VERDICT_LABELS[coach.verdict]}</span>
                    <div className="coach-explanation">{coach.plain ?? coach.note}</div>
                    {coach.verdict !== "good" && (
                      <div className="coach-alternative"><b>Better choice:</b> {coach.best}</div>
                    )}
                    {coach.evLoss > 0 && <div className="muted tiny">Estimated difference: {coach.evLoss.toFixed(1)} chips. This is an estimate, not a guaranteed result.</div>}
                  </div>
                ) : (
                  <p className="why">🤖 {thought.plain ?? thought.summary}</p>
                )}
                <details className="beginner-glossary">
                  <summary>Quick poker glossary</summary>
                  <dl>
                    <dt>Chance to win</dt><dd>How often this hand is expected to win against the opponents' estimated hands.</dd>
                    <dt>Pot odds</dt><dd>The price of calling compared with the money already in the pot.</dd>
                    <dt>Opponent's range</dt><dd>The collection of hands they might have. It is an estimate based on their actions, not a known fact.</dd>
                    <dt>Expected value</dt><dd>The average result of making the same decision many times. A good decision can still lose this hand.</dd>
                    <dt>Position</dt><dd>How late you act in a betting round. Acting later gives you more information.</dd>
                  </dl>
                </details>
                <button className="small ghost" onClick={() => setShowMaths((x) => !x)}>
                  {showMaths ? "Hide the maths" : "Show the maths"}
                </button>
              </>
            )}
            {thought && (!simple || showMaths) ? (
              <ThoughtView t={thought} coach={coach} took={tookLabel} bare={simple} />
            ) : thought ? null : (
              <p className="muted">
                {actor?.id === heroId ? "Coach review is still loading…" : "Reasoning not stored for this hand (only the most recent hands keep full detail)."}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
