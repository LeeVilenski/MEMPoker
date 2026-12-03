"use client";

import { useEffect, useMemo, useState } from "react";
import { legalActions, potSize } from "@/engine/game";
import type { HandState, PlayerAction } from "@/engine/types";

export function Controls({ hand, onAct, step }: { hand: HandState; onAct: (a: PlayerAction) => void; step: number }) {
  const legal = legalActions(hand);
  const pot = potSize(hand);
  const [betTo, setBetTo] = useState(0);

  useEffect(() => {
    if (legal) setBetTo(legal.minTo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hand.log.length]);

  const presets = useMemo(() => {
    if (!legal || !(legal.canBet || legal.canRaise)) return [];
    const sized = (f: number) => {
      const to = hand.currentBet + Math.round(((pot + legal.callAmount) * f) / step) * step;
      return Math.min(legal.maxTo, Math.max(legal.minTo, to));
    };
    const preflopOpen = hand.street === "preflop" && hand.currentBet === hand.config.bigBlind;
    if (preflopOpen) {
      const bb = hand.config.bigBlind;
      const clampTo = (x: number) => Math.min(legal.maxTo, Math.max(legal.minTo, x));
      return [
        { label: "2.5x", to: clampTo(2.5 * bb) },
        { label: "3x", to: clampTo(3 * bb) },
        { label: "4x", to: clampTo(4 * bb) },
        { label: "Pot", to: sized(1) },
        { label: "All-in", to: legal.maxTo },
      ];
    }
    return [
      { label: "⅓", to: sized(1 / 3) },
      { label: "½", to: sized(0.5) },
      { label: "¾", to: sized(0.75) },
      { label: "Pot", to: sized(1) },
      { label: "All-in", to: legal.maxTo },
    ];
  }, [hand, legal, pot, step]);

  if (!legal) return null;
  const aggressive = legal.canBet || legal.canRaise;
  const betFraction = aggressive ? (betTo - hand.currentBet) / Math.max(1, pot + legal.callAmount) : 0;

  return (
    <div className="controls-inner">
      <div className="row">
        {legal.canFold && (
          <button className="fold" onClick={() => onAct({ type: "fold" })}>
            Fold
          </button>
        )}
        {legal.canCheck && <button onClick={() => onAct({ type: "check" })}>Check</button>}
        {legal.canCall && <button onClick={() => onAct({ type: "call" })}>Call {legal.callAmount}</button>}
        {aggressive && (
          <button className="raise" onClick={() => onAct({ type: legal.canBet ? "bet" : "raise", to: betTo })}>
            {betTo >= legal.maxTo ? "All-in" : legal.canBet ? "Bet" : "Raise to"} {betTo}
          </button>
        )}
      </div>
      {aggressive && (
        <>
          <div className="row presets">
            {presets.map((p) => (
              <button key={p.label} className="small" onClick={() => setBetTo(p.to)}>
                {p.label}
              </button>
            ))}
          </div>
          <input
            type="range"
            min={legal.minTo}
            max={legal.maxTo}
            step={step}
            value={betTo}
            onChange={(e) => setBetTo(Number(e.target.value))}
            aria-label="Bet size"
          />
        </>
      )}
      <p className="muted hint">
        {legal.canCall && <>Pot odds: you need {Math.round((legal.callAmount / (pot + legal.callAmount)) * 100)}% equity to call. </>}
        {aggressive && hand.street !== "preflop" && <>Your bet is {Math.round(betFraction * 100)}% of the pot.</>}
      </p>
    </div>
  );
}
