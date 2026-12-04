"use client";

import { useMemo, useState } from "react";
import { keyDecision, VERDICT_LABELS, type DecisionReview, type HandReview } from "@/ai/coach";
import type { Thought } from "@/ai/rangeBot";
import { describeEntry } from "@/engine/describe";
import { applyAction, potSize, startHand } from "@/engine/game";
import type { HandState, LogEntry, PlayerAction } from "@/engine/types";
import type { SeatInfo } from "@/game/session";
import { Table } from "./Table";
import { CoachText, expandPokerTerms } from "./CoachText";
import { CoachCard } from "./CoachCard";
import { HandExport } from "./HandExport";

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
          <CoachText>{coach.note}</CoachText>
        </div>
      )}
      {!bare && !coach && <div className="why"><span aria-hidden="true">🤖 </span><CoachText>{t.summary}</CoachText></div>}

      <h4>
        Hand: {t.myCards} {t.myHand ? `· ${t.myHand}` : ""} {t.street !== "preflop" && (t.inPosition ? "· in position" : "· out of position")}
      </h4>

      {t.chart && (
        <div className="metric">
          <div className="metric-label">
            Hand strength: top {Math.max(1, Math.round((1 - t.chart.strength) * 100))}% · opening range from {expandPokerTerms(t.chart.position)}: {pct(t.chart.width)}
          </div>
          <Bar value={t.chart.strength} marker={1 - t.chart.width} tone={t.chart.strength >= 1 - t.chart.width ? "good" : "bad"} />
          <div className="muted tiny">Bar = hand strength; line = where the opening range starts.</div>
        </div>
      )}

      {(t.reads.some((r) => r.steps.length) ? t.reads.filter((r) => r.steps.length) : t.reads.slice(0, 1)).map((r) => (
        <div key={r.name} className="read">
          <h4>
            {r.name === "You" ? "Your" : `${r.name}'s`} likely range ({expandPokerTerms(r.position)}) · about {pct(r.width)} of hands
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
  const [section, setSection] = useState<"summary" | "decisions" | "replay" | "maths">("summary");
  const allSteps = useMemo(() => buildSteps(hand), [hand]);
  const [mineOnly, setMineOnly] = useState(true);
  const [revealAll, setRevealAll] = useState(false);
  const heroSteps = allSteps.filter((s) => !s.entry || s.entry.playerId === heroId);
  const steps = mineOnly ? heroSteps : allSteps;
  const [idx, setIdx] = useState(0);
  const step = steps[Math.min(idx, steps.length - 1)];
  const coach = review?.decisions.find((d) => d.logIndex === step.logIndex);
  const thought = coach?.thought ?? thoughts[step.logIndex];
  const shown = new Set(hand.log.filter((e) => e.kind === "showdown").map((e) => (e as { playerId: string }).playerId));
  const isFinal = !step.entry;
  const actor = step.entry ? hand.players.find((p) => p.id === step.entry!.playerId) : null;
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
    <div className="viewer review-workspace">
      <div className="viewer-head">
        <button className="small ghost" onClick={onClose}>← Back to table</button>
        <span className="viewer-head-right">
          <HandExport hand={hand} heroId={heroId} review={review} />
          <span>Hand #{hand.config.handNumber}</span>
        </span>
      </div>

      <nav className="review-nav" aria-label="Hand review sections">
        <button className={section === "summary" ? "active" : ""} onClick={() => setSection("summary")}>
          <span>01</span> Overview
        </button>
        <button className={section === "decisions" ? "active" : ""} onClick={() => { setSection("decisions"); setMineOnly(true); setIdx(0); }}>
          <span>02</span> My decisions <small>{review?.decisions.length ?? 0}</small>
        </button>
        <button className={section === "replay" ? "active" : ""} onClick={() => { setSection("replay"); setMineOnly(false); setIdx(0); }}>
          <span>03</span> Hand replay
        </button>
        <button className={section === "maths" ? "active" : ""} onClick={() => { setSection("maths"); setMineOnly(true); setIdx(0); }}>
          <span>04</span> Poker maths
        </button>
      </nav>

      {section === "summary" && (
        <section className="review-section">
          <div className="review-section-title">
            <div><span className="eyebrow">HAND #{hand.config.handNumber}</span><h2>How did you play?</h2></div>
            <span className="review-count">{review?.decisions.length ?? 0} decisions</span>
          </div>
          {review ? (
            <>
              <CoachText className="review-lead">{simple && review.plainSummary ? review.plainSummary : review.summary}</CoachText>
              <div className="review-scoreline">
                <div><b>{goodCount}</b><span>Good decisions</span></div>
                <div><b>{improveCount}</b><span>To work on</span></div>
                <div><b>{review.decisions.length - goodCount - improveCount}</b><span>Close calls</span></div>
              </div>
              {simple && !biggest && keyDecision(review) && (
                <div className="review-focus">
                  <span className="eyebrow">KEY MOMENT</span>
                  <CoachCard d={keyDecision(review)!} showStreet />
                </div>
              )}
              {biggest && (
                <div className="review-focus">
                  <span className="eyebrow">BIGGEST OPPORTUNITY</span>
                  {simple && biggest.coaching ? <CoachCard d={biggest} showStreet /> : (
                    <>
                      <b>{biggest.street} · {biggest.took}</b>
                      <p> {biggest.best} would have been better. Open My decisions to see why.</p>
                    </>
                  )}
                  <button className="small" onClick={() => {
                    const target = heroSteps.findIndex((x) => x.logIndex === biggest.logIndex);
                    setMineOnly(true); setIdx(Math.max(0, target)); setSection("decisions");
                  }}>Review this decision →</button>
                </div>
              )}
              <h3 className="review-subheading">Your decisions in this hand</h3>
              <div className="decision-list">
                {review.decisions.map((d, i) => {
                  const target = heroSteps.findIndex((x) => x.logIndex === d.logIndex);
                  return (
                    <button key={d.logIndex} className="decision-link" onClick={() => { setMineOnly(true); setIdx(Math.max(0, target)); setSection("decisions"); }}>
                      <span className={`decision-dot ${d.verdict}`}>{i + 1}</span>
                      <span className="decision-link-copy"><b>{d.street} · {d.took}</b><small>{d.verdict === "good" ? "Good decision" : d.verdict === "close" ? "Close decision" : "Room to improve"}</small></span>
                      <span className="decision-link-arrow">→</span>
                    </button>
                  );
                })}
              </div>
              {review.ranges && review.ranges.length > 0 && (
                <>
                  <h3 className="review-subheading">Advanced: what their betting may suggest</h3>
                  <p className="muted range-intro">These are estimates, not known cards. Start with the coaching above: notice who raised, how many players stayed in, the size of each bet, and how the board changed. Expand a player only if you want to inspect the model's possible hands.</p>
                  <div className="range-stories">
                    {review.ranges.map((r) => (
                      <details key={r.name} className="range-story">
                        <summary><b>{r.isYou ? "You, as they saw you" : r.name}</b> <small>{r.position}</small></summary>
                        <ol>
                          {r.steps.map((st, i) => (
                            <li key={i}><b>{st.action}</b><span>{st.summary}</span></li>
                          ))}
                        </ol>
                      </details>
                    ))}
                  </div>
                </>
              )}
            </>
          ) : (
            <p className="muted">The coach review is still being prepared for this hand.</p>
          )}
          <p className="review-footnote">We assess the decision using the information available at the time — not whether you happened to win the pot.</p>
        </section>
      )}

      {(section === "decisions" || section === "replay") && (
        <section className="review-section">
          <div className="review-section-title">
            <div><span className="eyebrow">{section === "decisions" ? "COACHING" : "TIMELINE"}</span><h2>{section === "decisions" ? "Your decisions" : "Replay the hand"}</h2></div>
            <span className="review-count">{Math.min(idx + 1, steps.length)} / {steps.length}</span>
          </div>
          <div className="viewer-toggles">
            {section === "replay" && (
              <>
                <label><input type="checkbox" checked={revealAll} onChange={(e) => setRevealAll(e.target.checked)} /> Show everyone&apos;s cards</label>
              </>
            )}
          </div>
          <div className="review-table-wrap">
            <Table hand={step.state} heroId={heroId} seats={seats}
              reveal={(id) => revealAll || (isFinal && shown.has(id))}
              highlightId={actor?.id ?? null} simple={simple} />
          </div>
          <div className="review-step-meta">
            <b>{isFinal ? "Result" : `${step.entry!.street[0].toUpperCase() + step.entry!.street.slice(1)} · pot ${potSize(step.state)}`}</b>
            {!isFinal && <span>{describeEntry(step.entry!, hand, simple)}</span>}
          </div>
          {section === "decisions" && (
            thought ? (
              <div className="decision-coaching">
                {coach && simple && coach.coaching ? (
                  <CoachCard d={coach} />
                ) : coach ? (
                  <>
                    <span className={`verdict-pill ${coach.verdict}`}>{VERDICT_LABELS[coach.verdict]}</span>
                    <CoachText>{simple ? coach.plain ?? coach.note : coach.note}</CoachText>
                    {coach.verdict !== "good" && <div className="review-better"><b>Better choice</b><span>{coach.best}</span></div>}
                  </>
                ) : <CoachText>{thought.plain ?? thought.summary}</CoachText>}
                <button className="small ghost" onClick={() => setSection("maths")}>See the reasoning and maths →</button>
              </div>
            ) : <p className="muted">No stored coaching notes for this action.</p>
          )}
          {section === "replay" && isFinal && (
            <ul className="steps">{hand.log.filter((e) => e.kind === "showdown" || e.kind === "award" || e.kind === "uncalled").map((e, i) => <li key={i}>{describeEntry(e, hand)}</li>)}</ul>
          )}
          <div className="review-pager">
            <button className="small" disabled={idx === 0} onClick={() => setIdx((i) => Math.max(0, i - 1))}>← Previous</button>
            <input type="range" min={0} max={steps.length - 1} value={Math.min(idx, steps.length - 1)} onChange={(e) => setIdx(Number(e.target.value))} aria-label="Hand step" />
            <button className="small" disabled={idx >= steps.length - 1} onClick={() => setIdx((i) => Math.min(steps.length - 1, i + 1))}>Next →</button>
          </div>
        </section>
      )}

      {section === "maths" && (
        <section className="review-section">
          <div className="review-section-title">
            <div><span className="eyebrow">UNDER THE HOOD</span><h2>Why was that the right play?</h2></div>
          </div>
          <p className="review-intro">Choose one of your decisions to inspect the estimated ranges, chance to win and expected value. These are models, not certainties.</p>
          <div className="maths-decision-picker">
            {review?.decisions.map((d, i) => {
              const target = steps.findIndex((x) => x.logIndex === d.logIndex);
              return <button className={idx === target ? "selected" : ""} key={d.logIndex} onClick={() => setIdx(Math.max(0, target))}>{i + 1}. {d.street} · {d.took}</button>;
            })}
          </div>
          {thought ? <ThoughtView t={thought} coach={coach} took={tookLabel} /> : <p className="muted">No detailed reasoning stored for this decision.</p>}
          <details className="beginner-glossary">
            <summary>Quick poker glossary</summary>
            <dl>
              <dt>Equity</dt><dd>Your estimated chance of winning against the opponents&apos; possible hands.</dd>
              <dt>Pot odds</dt><dd>The price of calling compared with the money already in the pot.</dd>
              <dt>Range</dt><dd>The hands an opponent might have, estimated from their actions.</dd>
              <dt>Expected value</dt><dd>The average result of making the same decision many times.</dd>
              <dt>Position</dt><dd>How late you act in a betting round. Acting later gives more information.</dd>
            </dl>
          </details>
        </section>
      )}
    </div>
  );
}
