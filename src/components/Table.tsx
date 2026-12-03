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

type SeatAction = { text: string; kind: "fold" | "check" | "call" | "bet" | "raise" | "allin" };

function lastActions(hand: HandState): Record<string, SeatAction> {
  const out: Record<string, SeatAction> = {};
  for (const e of hand.log as LogEntry[]) {
    if (e.kind === "street") {
      // A new street clears ordinary actions, but folded players remain folded.
      for (const k of Object.keys(out)) if (out[k].kind !== "fold" && out[k].kind !== "allin") delete out[k];
    }
    if (e.kind !== "action") continue;
    if (e.action === "fold") out[e.playerId] = { text: "Fold", kind: "fold" };
    else if (e.action === "check") out[e.playerId] = { text: "Check", kind: "check" };
    else if (e.action === "call") out[e.playerId] = { text: `Call ${e.amount}`, kind: e.isAllIn ? "allin" : "call" };
    else out[e.playerId] = { text: `${e.action === "raise" ? "Raise" : "Bet"} ${e.to}`, kind: e.isAllIn ? "allin" : e.action };
    if (e.isAllIn) out[e.playerId] = { text: `All-in ${e.to}`, kind: "allin" };
  }
  return out;
}

export function Table({ hand, heroId, seats, reveal, stats, showStyles, hud, highlightId, simple }: Props) {
  const n = hand.players.length;
  const heroIdx = Math.max(0, hand.players.findIndex((p) => p.id === heroId));
  const acting = highlightId !== undefined ? highlightId : hand.toAct !== null ? hand.players[hand.toAct].id : null;
  const actions = lastActions(hand);
  const pot = potSize(hand);
  const streetContribution = hand.players.reduce((sum, player) => sum + player.committedStreet, 0);
  const mainPot = hand.isComplete ? pot : Math.max(0, pot - streetContribution);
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
        <div className="pot-total">
          <div className="pot">Pot {mainPot.toLocaleString()}</div>
          {!hand.isComplete && streetContribution > 0 && <div className="pot-sub">Total {pot.toLocaleString()}</div>}
        </div>
      </div>

      {hand.players.map((p, i) => {
        const { x, y } = place(i);
        const info = seats.find((s) => s.id === p.id);
        const isHero = p.id === heroId;
        const st = stats?.[p.id];
        const action = actions[p.id];
        // Place each bet on the line between its owner and the centre, not in fixed slots.
        // The hero's marker sits beside the hole cards to keep the pot/board clear.
        const chipX = isHero ? x - 9 : x + (50 - x) * 0.34;
        const chipY = isHero ? y - 2 : y + (50 - y) * 0.34;
        const isBtn = i === hand.config.buttonIndex;
        // Keep the dealer disc attached to the side of the player's nameplate.
        const btnX = x + (x < 50 ? 9 : -9);
        const btnY = y + 2;
        const showStreetBet = p.committedStreet > 0 && !p.folded && !hand.isComplete;
        const betKind = action?.kind ?? "blind";
        const betText = action?.text ?? `Blind ${p.committedStreet}`;
        return (
          <div key={p.id}>
            <div
              className={`pseat ${isHero ? "hero" : ""} ${acting === p.id ? "acting" : ""} ${p.folded ? "folded" : ""} ${action?.kind === "raise" ? "raised" : ""} ${hand.isComplete && winners.has(p.id) ? "winner" : ""}`}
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
                  {action?.kind === "fold" && <span className="paction folded-tag">FOLD</span>}
                  {action?.kind === "check" && <span className="paction check-tag">Check</span>}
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

            </div>
            {showStreetBet && (
              <div
                className={`pchip ${betKind}`}
                data-direction={isHero ? "right" : y > 50 ? "down" : "up"}
                style={{ left: `${chipX}%`, top: `${chipY}%` }}
              >
                <span className="chip-stack" aria-hidden="true"><i /><i /><i /></span>
                <span>{betText}</span>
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
