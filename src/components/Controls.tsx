"use client";

import { useEffect, useMemo, useState } from "react";
import { legalActions, potSize } from "@/engine/game";
import type { HandState, PlayerAction } from "@/engine/types";
import { callNeeds, potShare, timesIn } from "@/ai/plain";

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
        { label: "2.5 BB", to: clampTo(2.5 * bb) },
        { label: "3 BB", to: clampTo(3 * bb) },
        { label: "4 BB", to: clampTo(4 * bb) },
        { label: "Pot", to: sized(1) },
        { label: "All-in", to: legal.maxTo },
      ];
    }
    return [
      { label: "⅓ pot", to: sized(1 / 3) },
      { label: "½ pot", to: sized(0.5) },
      { label: "¾ pot", to: sized(0.75) },
      { label: "Pot", to: sized(1) },
      { label: "All-in", to: legal.maxTo },
    ];
  }, [hand, legal, pot, step]);

  useEffect(() => {
    if (!legal) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return;
      const target = event.target;
      if (target instanceof HTMLElement && (
        target.isContentEditable ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)
      )) return;

      switch (event.key.toLowerCase()) {
        case "f":
          if (legal.canFold) { event.preventDefault(); onAct({ type: "fold" }); }
          break;
        case "x":
          if (legal.canCheck || legal.canCall) {
            event.preventDefault();
            onAct(legal.canCheck ? { type: "check" } : { type: "call" });
          }
          break;
        case "r":
          if (legal.canBet || legal.canRaise) {
            event.preventDefault();
            onAct({ type: legal.canBet ? "bet" : "raise", to: betTo });
          }
          break;
        case "1":
        case "2":
        case "3":
        case "4":
        case "5": {
          const preset = presets[Number(event.key) - 1];
          if (preset && (legal.canBet || legal.canRaise)) {
            event.preventDefault();
            onAct({ type: legal.canBet ? "bet" : "raise", to: preset.to });
          }
          break;
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [legal, betTo, onAct]);

  if (!legal) return null;
  const aggressive = legal.canBet || legal.canRaise;
  const betFraction = aggressive ? (betTo - hand.currentBet) / Math.max(1, pot + legal.callAmount) : 0;

  return (
    <div className="controls-inner">
      <div className="row">
        {legal.canFold && (
          <button className="fold" onClick={() => onAct({ type: "fold" })}>
            Fold <kbd className="action-key">F</kbd>
          </button>
        )}
        {(legal.canCheck || legal.canCall) && (
          <button onClick={() => onAct(legal.canCheck ? { type: "check" } : { type: "call" })}>
            {legal.canCheck ? "Check" : "Call " + legal.callAmount} <kbd className="action-key">X</kbd>
          </button>
        )}
        {aggressive && (
          <button className="raise" onClick={() => onAct({ type: legal.canBet ? "bet" : "raise", to: betTo })}>
            {betTo >= legal.maxTo ? "All-in" : legal.canBet ? "Bet" : "Raise to"} {betTo} <kbd className="action-key">R</kbd>
          </button>
        )}
      </div>
      {aggressive && (
        <>
          <div className="row presets">
            {presets.map((p) => (
              <button key={p.label} className={`small preset ${betTo === p.to ? "on" : ""}`} onClick={() => setBetTo(p.to)}>
                <span><kbd className="action-key">{presets.indexOf(p) + 1}</kbd> {p.label}</span>
                <small>{p.to.toLocaleString()}</small>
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
          <p className="muted tiny keyboard-hint">Press <kbd className="action-key">1</kbd>–<kbd className="action-key">5</kbd> to make the corresponding raise. <kbd className="action-key">R</kbd> uses the selected custom size.</p>
        </>
      )}
      <p className="muted hint">
        {legal.canCall && <>To call {legal.callAmount.toLocaleString()} and win {pot.toLocaleString()}, you need to win {timesIn(callNeeds(legal.callAmount, pot))}. </>}
        {aggressive && hand.street !== "preflop" && <>Your bet is {potShare(betTo - hand.currentBet, pot + legal.callAmount)} ({Math.round(betFraction * 100)}%).</>}
        {aggressive && hand.street === "preflop" && <>Raising to {betTo.toLocaleString()} is {+(betTo / hand.config.bigBlind).toFixed(1)} big blinds, with {pot.toLocaleString()} in the pot.</>}
      </p>
    </div>
  );
}
