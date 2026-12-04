"use client";

import { useMemo, useState } from "react";
import type { HandReview } from "@/ai/coach";
import { buildQuiz, STRENGTH_CHOICES, type StrengthAnswer } from "@/ai/quiz";
import { fractionText } from "@/ai/plain";
import { Cards, HandLadder } from "./CoachCard";

const STREET: Record<string, string> = { flop: "On the flop", turn: "On the turn", river: "On the river" };

/**
 * Practice on your own past spots: guess how often your hand beat what they
 * likely had, then pick the play, then see the coach's answer.
 */
export function QuizPanel({ reviews, bigBlind }: { reviews: Record<number, HandReview>; bigBlind: number }) {
  // Built when you open it, so a quiz doesn't reshuffle as new hands finish.
  const [started, setStarted] = useState(false);
  const count = Object.keys(reviews).length;
  const items = useMemo(() => (started ? buildQuiz(reviews, bigBlind) : []), [started]); // eslint-disable-line react-hooks/exhaustive-deps
  const available = useMemo(() => buildQuiz(reviews, bigBlind, 1).length > 0, [count]); // eslint-disable-line react-hooks/exhaustive-deps
  const [i, setI] = useState(0);
  const [strength, setStrength] = useState<StrengthAnswer | null>(null);
  const [play, setPlay] = useState<string | null>(null);
  const [score, setScore] = useState({ strength: 0, play: 0, asked: 0 });

  if (!started) {
    return (
      <section className="panel quiz-panel">
        <h3><span aria-hidden="true">🎯</span> Test yourself</h3>
        <p className="muted">
          Replay spots from your own hands: guess how strong your hand was against what they likely had, pick a play, then see the coach&apos;s answer.
        </p>
        {available ? (
          <button onClick={() => setStarted(true)}>Start practice</button>
        ) : (
          <p className="muted tiny">Play a few more hands past the flop and your practice spots will appear here.</p>
        )}
      </section>
    );
  }

  const q = items[i];
  if (!q) {
    return (
      <section className="panel quiz-panel">
        <h3><span aria-hidden="true">🎯</span> Practice done</h3>
        <p>
          Hand strength: <b>{score.strength} of {score.asked}</b> right. Best play: <b>{score.play} of {score.asked}</b> right.
        </p>
        <button onClick={() => { setStarted(false); setI(0); setScore({ strength: 0, play: 0, asked: 0 }); }}>Done</button>
      </section>
    );
  }

  const strengthRight = strength === q.strengthAnswer;
  const playRight = play !== null && q.rightPlays.includes(play);
  const next = () => {
    setScore((s) => ({ strength: s.strength + (strengthRight ? 1 : 0), play: s.play + (playRight ? 1 : 0), asked: s.asked + 1 }));
    setStrength(null);
    setPlay(null);
    setI(i + 1);
  };

  return (
    <section className="panel quiz-panel" aria-live="polite">
      <div className="quiz-head">
        <h3><span aria-hidden="true">🎯</span> Spot {i + 1} of {items.length}</h3>
        <small className="muted">Hand #{q.handNumber} · {STREET[q.street] ?? q.street}</small>
      </div>
      <p className="quiz-cards">
        You: <b><Cards text={q.yourCards} terms={false} /></b> · Board: <b><Cards text={q.board.join(" ")} terms={false} /></b>
      </p>
      <p><Cards text={q.story} /></p>
      {q.price && <p className="muted"><span aria-hidden="true">💰 </span>{q.price}</p>}

      <p className="quiz-q">1. Of the hands {q.opponent} would play this way, how many does your hand beat right now?</p>
      <div className="quiz-choices">
        {STRENGTH_CHOICES.map((c) => (
          <button
            key={c.value}
            disabled={strength !== null}
            className={`small ${strength === null ? "" : c.value === q.strengthAnswer ? "right" : c.value === strength ? "wrong" : ""}`}
            onClick={() => setStrength(c.value)}
          >
            {c.label}
          </button>
        ))}
      </div>
      {strength !== null && (
        <p className={strengthRight ? "quiz-good" : "quiz-bad"}>
          {strengthRight ? "Right. " : "Not quite. "}You beat about {fractionText(q.beatShare)} of them.
        </p>
      )}

      {strength !== null && (
        <>
          <p className="quiz-q">2. What&apos;s the best play?</p>
          <div className="quiz-choices">
            {q.plays.map((p) => (
              <button
                key={p}
                disabled={play !== null}
                className={`small ${play === null ? "" : q.rightPlays.includes(p) ? "right" : p === play ? "wrong" : ""}`}
                onClick={() => setPlay(p)}
              >
                {p}
              </button>
            ))}
          </div>
        </>
      )}

      {play !== null && (
        <div className="quiz-reveal">
          <p className={playRight ? "quiz-good" : "quiz-bad"}>
            {playRight ? "Right." : `The coach prefers ${q.rightPlays.join(" or ").toLowerCase()}.`} At the table you chose {q.youDid}.
          </p>
          {q.reveal.strength && <p><span aria-hidden="true">📊 </span><Cards text={q.reveal.strength} /></p>}
          {q.reveal.why && <p><span aria-hidden="true">❓ </span><Cards text={q.reveal.why} /></p>}
          {q.reveal.ladder && <HandLadder name={q.reveal.ladder.name} rungs={q.reveal.ladder.rungs} />}
          <button onClick={next}>{i + 1 < items.length ? "Next spot" : "See your score"}</button>
        </div>
      )}
    </section>
  );
}
