"use client";

import { useState } from "react";
import type { HandReview } from "@/ai/coach";
import type { HandState } from "@/engine/types";
import { download, exportHandText } from "@/lib/export";

/** Copy or download one hand's coaching as text. */
export function HandExport({ hand, heroId, review, title }: { hand: HandState; heroId: string; review?: HandReview; title?: string }) {
  const [copied, setCopied] = useState(false);
  const text = () => exportHandText(hand, heroId, review, title);
  return (
    <span className="hand-export">
      <button
        className="small"
        onClick={() =>
          navigator.clipboard?.writeText(text()).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1800);
          })
        }
      >
        {copied ? "Copied ✓" : "Copy hand"}
      </button>
      <button className="small" onClick={() => download(`mempoker-hand-${hand.config.handNumber}.txt`, text(), "text/plain")}>
        Download .txt
      </button>
    </span>
  );
}
