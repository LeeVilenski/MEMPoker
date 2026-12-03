"use client";

import { classOf } from "@/ai/combos";
import { PROFILES } from "@/ai/profiles";
import { seatName } from "@/ai/plain";
import { describeHolding } from "@/ai/strength";
import type { Card } from "@/engine/cards";
import { cardToInt } from "@/engine/fastEval";
import type { PlayerStats } from "@/ai/tracker";
import { potSize } from "@/engine/game";
import type { HandState, LogEntry } from "@/engine/types";
import type { SeatInfo } from "@/game/session";
import { CardView, EmptySlot } from "./CardView";

interface Props {
  hand: HandState;
  heroId: string;
  seats: SeatInfo[];
  /** Whether to show a player's hole cards. */
  reveal: (playerId: string) => boolean;
  stats?: Record<string, PlayerStats>;
  showStyles?: boolean;
  hud?: boolean;
  /** Player to highlight as acting (defaults to whoever is to act). */
  highlightId?: string | null;
  /** Plain seat names ("Dealer", "Big blind"…) instead of BTN/BB/UTG. */
  simple?: boolean;
}

/** What a player holds right now: "AKs" preflop, "Pair of Kings + flush draw" after the flop. */
export function handLabel(hole: Card[], board: Card[]): string {
  if (hole.length !== 2) return "";
  const h = hole.map(cardToInt);
  if (board.length < 3) return classOf(h[0], h[1]);
  const text = describeHolding(h, board.map(cardToInt));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const ACTION_WORDS: Record<string, string> = { fold: "Fold", check: "Check", call: "Call", bet: "Bet", raise: "Raise" };

function lastActions(hand: HandState): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of hand.log as LogEntry[]) {
    if (e.kind === "street") {
      // New street: clear everything except folds and all-ins.
      for (const k of Object.keys(out)) if (out[k] !== "Fold" && out[k] !== "All-in") delete out[k];
    }
    if (e.kind !== "action") continue;
    const word = e.isAllIn ? "All-in" : ACTION_WORDS[e.action];
    out[e.playerId] = e.action === "bet" || e.action === "raise" ? `${word} ${e.to}` : e.action === "call" ? `Call ${e.amount}` : word;
    if (e.isAllIn) out[e.playerId] = "All-in";
  }
  return out;
}

export function Table({ hand, heroId, seats, reveal, stats, showStyles, hud, highlightId, simple }: Props) {
  const n = hand.players.length;
  const heroIdx = Math.max(0, hand.players.findIndex((p) => p.id === heroId));
  const acting = highlightId !== undefined ? highlightId : hand.toAct !== null ? hand.players[hand.toAct].id : null;
  const labels = lastActions(hand);
  const pot = potSize(hand);
  const winners = new Set(hand.result?.pots.flatMap((p) => p.winners) ?? []);
  const tall = n > 6;

  const place = (i: number) => {
    const k = (i - heroIdx + n) % n;
    const angle = Math.PI / 2 + (k * 2 * Math.PI) / n;
    // Keep the full player panels inside the felt area so seats do not collide with the HUD or controls.
    const radiusX = tall ? 41 : 39;
    const radiusY = tall ? 36 : 32;
    return { x: 50 + radiusX * Math.cos(angle), y: 50 + radiusY * Math.sin(angle) };
  };

  return (
    <div className={`table ${tall ? "tall" : ""}`}>
      <div className="felt-oval" />
      <div className="center">
        <div className="board">
          {[0, 1, 2, 3, 4].map((i) => (hand.board[i] ? <CardView key={i} card={hand.board[i]} /> : <EmptySlot key={i} />))}
        </div>
        <div className="pot">Pot {pot}</div>
      </div>

      {hand.players.map((p, i) => {
        const { x, y } = place(i);
        const info = seats.find((s) => s.id === p.id);
        const isHero = p.id === heroId;
        const st = stats?.[p.id];
        // Keep bet markers close to the player, outside the central board footprint.
        const chipX = x + (x - 50) * 0.12;
        const chipY = y + (y - 50) * 0.12;
        const isBtn = i === hand.config.buttonIndex;
        // Dealer disc sits beside the seat, towards the centre (to the side for the bottom seat).
        const bottom = y >= 70;
        const btnX = bottom ? x + 22 : x + (50 - x) * 0.3 + (x < 50 ? 5 : -5);
        const btnY = bottom ? y - 4 : y + (50 - y) * 0.3;
        const showStreetBet = p.committedStreet > 0 && !hand.isComplete;
        return (
          <div key={p.id}>
            <div
              className={`pseat ${isHero ? "hero" : ""} ${acting === p.id ? "acting" : ""} ${p.folded ? "folded" : ""} ${hand.isComplete && winners.has(p.id) ? "winner" : ""}`}
              style={{ left: `${x}%`, top: `${y}%` }}
            >
              <div className="pcards">
                {p.holeCards.map((c, j) => (
                  <CardView key={j} card={c} hidden={!isHero && !reveal(p.id)} size={isHero ? "md" : "sm"} />
                ))}
              </div>
              {(isHero || reveal(p.id)) && p.holeCards.length === 2 && (
                <div className={`phand ${isHero ? "mine" : ""}`}>{handLabel(p.holeCards, hand.board)}</div>
              )}
              <div className="pinfo">
                <div className="pname">
                  {p.name}
                  <span className="badge">{simple ? seatName(p.position) : p.position}</span>
                </div>
                <div className="pmeta">
                  <span className="pstack">{p.stack}</span>
                  {showStyles && info?.profile && <span className="pstyle">{PROFILES[info.profile].label}</span>}
                  {hud && !isHero && st && st.hands > 0 && (
                    <span className="phud" title="VPIP / PFR · hands">
                      {Math.round((st.vpip / st.hands) * 100)}/{Math.round((st.pfr / st.hands) * 100)} · {st.hands}
                    </span>
                  )}
                </div>
              </div>
              {labels[p.id] && <div className={`plast ${labels[p.id] === "Fold" ? "fold" : ""}`}>{labels[p.id]}</div>}
            </div>
            {showStreetBet && (
              <div className="pchip" style={{ left: `${chipX}%`, top: `${chipY}%` }}>
                {p.committedStreet}
              </div>
            )}
            {isBtn && (
              <div className="dealer" style={{ left: `${btnX}%`, top: `${btnY}%` }}>
                D
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
