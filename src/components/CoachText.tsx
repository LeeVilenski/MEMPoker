"use client";

import React from "react";

const expansions: Array<[RegExp, string]> = [
  [/\bBTN\b/gi, "button"],
  [/\bSB\b/g, "small blind"],
  [/\bBB\b/g, "big blind"],
  [/\bUTG\b/gi, "under the gun"],
  [/\bUTG\+1\b/gi, "under the gun plus one"],
  [/\bCO\b/g, "cutoff"],
  [/\bHJ\b/g, "hijack"],
  [/\bMP\b/g, "middle position"],
  [/\bEP\b/g, "early position"],
  [/\bLP\b/g, "late position"],
  [/\bIP\b/g, "in position"],
  [/\bOOP\b/g, "out of position"],
];

const tokenPattern = /\b(button|small blind|big blind|under the gun(?: plus one)?|cutoff|hijack|middle position|early position|late position|in position|out of position)\b|\b(fold(?:ed)?|call(?:ed)?|raise(?:d)?|bet|check(?:ed)?|all-in|shove|shoved|limp(?:ed)?)\b|\b(equity|pot odds|range|expected value|bluff(?:ing)?|semi-bluff|position|initiative|bubble pressure|big blinds?)\b/gi;

export function expandPokerTerms(text: string) {
  return expansions.reduce((value, [pattern, replacement]) => value.replace(pattern, replacement), text);
}

function styledSentence(sentence: string, key: number) {
  const expanded = expandPokerTerms(sentence);
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let match: RegExpExecArray | null;
  tokenPattern.lastIndex = 0;
  while ((match = tokenPattern.exec(expanded))) {
    if (match.index > last) nodes.push(expanded.slice(last, match.index));
    const value = match[0];
    const lower = value.toLowerCase();
    const tone = match[1] ? "position" : match[2] ? "action" : "concept";
    nodes.push(<strong key={`${key}-${match.index}`} className={`coach-term ${tone} ${tone === "action" ? `action-${lower.replace(/[^a-z]+/g, "-")}` : ""}`}>{value}</strong>);
    last = match.index + value.length;
  }
  if (last < expanded.length) nodes.push(expanded.slice(last));
  return <React.Fragment key={key}>{nodes}</React.Fragment>;
}

export function CoachText({ children, className = "" }: { children: string; className?: string }) {
  const sentences = children.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [children];
  return (
    <div className={`coach-rich-text ${className}`}>
      {sentences.filter((sentence) => sentence.trim()).map((sentence, index) => (
        <p key={index}>{styledSentence(sentence.trim(), index)}</p>
      ))}
    </div>
  );
}
