"use client";

import type { Lesson } from "@/ai/lessons";
import { Cards } from "./CoachCard";

/** One lesson, folded: the title, then the idea, an example and a rule of thumb. */
export function LessonBox({ lesson, label = "Lesson", open = false }: { lesson: Lesson; label?: string; open?: boolean }) {
  return (
    <details className="lesson-box" open={open}>
      <summary>
        <span aria-hidden="true">📘</span> {label}: <b>{lesson.title}</b>
      </summary>
      <p><Cards text={lesson.idea} /></p>
      <p className="lesson-example"><b>Example:</b> <Cards text={lesson.example} terms={false} /></p>
      <p className="lesson-rule"><b>Remember:</b> {lesson.rule}</p>
    </details>
  );
}
