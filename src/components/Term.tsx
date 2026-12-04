"use client";

import { useEffect, useRef, useState } from "react";
import { lookup } from "@/ai/glossary";

/**
 * A poker word you can tap: a small card with its meaning pops up under the
 * word, over the text, so the sentence isn't split. Tap again, tap elsewhere,
 * scroll or press Escape to close it.
 */
export function Term({ word, entryTerm }: { word: string; entryTerm: string }) {
  const [pos, setPos] = useState<{ left: number; top: number; width: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const entry = lookup(entryTerm);

  useEffect(() => {
    if (!pos) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== "Escape") return;
      if (e.type === "pointerdown" && btn.current?.contains(e.target as Node)) return;
      setPos(null);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [pos]);

  if (!entry) return <>{word}</>;
  const toggle = () => {
    if (pos || !btn.current) return setPos(null);
    const r = btn.current.getBoundingClientRect();
    const width = Math.min(320, window.innerWidth - 16);
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), top: r.bottom + 6, width });
  };
  return (
    <>
      <button ref={btn} type="button" className="term" aria-expanded={!!pos} onClick={toggle} title={entry.meaning}>
        {word}
      </button>
      {pos && (
        <span className="term-def" role="note" style={{ left: pos.left, top: pos.top, width: pos.width }}>
          <b>{entry.term[0].toUpperCase() + entry.term.slice(1)}:</b> {entry.meaning}
          {entry.example && <i> {entry.example}</i>}
        </span>
      )}
    </>
  );
}
