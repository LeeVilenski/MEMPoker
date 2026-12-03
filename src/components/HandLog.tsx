"use client";

import { VERDICT_LABELS, type HandReview } from "@/ai/coach";
import type { Thought } from "@/ai/rangeBot";
import { describeEntry } from "@/engine/describe";
import type { HandState } from "@/engine/types";

export function CoachNote({ verdict, best, note }: { verdict: keyof typeof VERDICT_LABELS; best: string; note: string }) {
  return (
    <div className={`coach ${verdict}`}>
      <span className="verdict">{VERDICT_LABELS[verdict]}</span>
      {verdict !== "good" && <span className="best"> · better: {best}</span>}
      <div>{note}</div>
    </div>
  );
}

export function HandLog({
  h,
  thoughts,
  review,
}: {
  h: HandState;
  thoughts: Record<number, Thought>;
  review?: HandReview;
}) {
  const coachAt = new Map(review?.decisions.map((d) => [d.logIndex, d]) ?? []);
  return (
    <ol>
      {h.log.map((e, i) => {
        const c = coachAt.get(i);
        const t = thoughts[i];
        return (
          <li key={i} className={e.kind === "street" ? "street" : ""}>
            {describeEntry(e, h)}
            {c && <CoachNote verdict={c.verdict} best={c.best} note={c.note} />}
            {t && <div className="why">🤖 {t.summary}</div>}
          </li>
        );
      })}
    </ol>
  );
}
