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
  /** Tournaments: a tag on a seat for a player who just sat down or just busted. */
  marks?: Record<string, { kind: "new" | "out"; text: string }>;
  /** Number of hole cards revealed during a staged showdown. */
  revealCards?: Record<string, number>;
  /** Number of community cards currently visible during a staged run-out. */
  boardVisibleCount?: number;
}

/** What a player holds right now: "AKs" preflop, "Pair of Kings + flush draw" after the flop. */
export function handLabel(hole: Card[], board: Card[]): string {
  if (hole.length !== 2) return "";
  const h = hole.map(cardToInt);
  if (board.length < 3) return classOf(h[0], h[1]);
  const text = describeHolding(h, board.map(cardToInt));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

type SeatAction = { verb: string; kind: "fold" | "check" | "call" | "bet" | "raise" | "allin" };

function lastActions(hand: HandState): Record<string, SeatAction> {
  const out: Record<string, SeatAction> = {};
  for (const e of hand.log as LogEntry[]) {
    if (e.kind === "street") {
      // A new street clears ordinary actions, but folded and all-in players keep their status.
      for (const k of Object.keys(out)) if (out[k].kind !== "fold" && out[k].kind !== "allin") delete out[k];
    }
    if (e.kind !== "action") continue;
    if (e.isAllIn) out[e.playerId] = { verb: "All-in", kind: "allin" };
    else if (e.action === "fold") out[e.playerId] = { verb: "Fold", kind: "fold" };
    else if (e.action === "check") out[e.playerId] = { verb: "Check", kind: "check" };
    else if (e.action === "call") out[e.playerId] = { verb: "Call", kind: "call" };
    else out[e.playerId] = { verb: e.action === "raise" ? "Raise" : "Bet", kind: e.action };
  }
  return out;
}

const fmt = (n: number) => n.toLocaleString();

export function Table({ hand, heroId, seats, reveal, stats, showStyles, hud, highlightId, simple, marks, revealCards, boardVisibleCount }: Props) {
  const n = hand.players.length;
  const heroIdx = Math.max(0, hand.players.findIndex((p) => p.id === heroId));
  const acting = highlightId !== undefined ? highlightId : hand.toAct !== null ? hand.players[hand.toAct].id : null;
  const actions = lastActions(hand);
  const pot = potSize(hand);
  const streetContribution = hand.players.reduce((sum, player) => sum + player.committedStreet, 0);
  const mainPot = hand.isComplete ? pot : Math.max(0, pot - streetContribution);
  const winners = new Set(hand.result?.pots.flatMap((p) => p.winners) ?? []);
  const tall = n > 6;

  // Seats sit on the rail; bets and the dealer button sit on the felt in front of each seat.
  const radiusX = tall ? 41 : 39;
  const radiusY = tall ? 36 : 32;
  const angleOf = (i: number) => Math.PI / 2 + (((i - heroIdx + n) % n) * 2 * Math.PI) / n;
  const at = (angle: number, scale: number) => ({
    x: 50 + radiusX * scale * Math.cos(angle),
    y: 50 + radiusY * scale * Math.sin(angle),
  });

  return (
    <div className={`table ${tall ? "tall" : ""}`}>
      <div className="felt-oval" />
      <div className="center">
        <div className="board">
          {[0, 1, 2, 3, 4].map((i) => (hand.board[i] && i < (boardVisibleCount ?? hand.board.length) ? <CardView key={i} card={hand.board[i]} animateDeal={boardVisibleCount !== undefined && i === boardVisibleCount - 1} /> : <EmptySlot key={i} />))}
        </div>
        <div className="pot-total">
          <div className="pot">Pot {fmt(pot)}</div>
          {!hand.isComplete && streetContribution > 0 && mainPot > 0 && (
            <div className="pot-sub">
              {fmt(mainPot)} in the middle + {fmt(streetContribution)} in bets
            </div>
          )}
        </div>
      </div>

      {hand.players.map((p, i) => {
        const angle = angleOf(i);
        const seat = at(angle, 1);
        const bet = at(angle, 0.6);
        // The button sits beside the seat's bet spot, rotated a little clockwise so it never covers the bet
        // (further out for you, as your cards are bigger).
        const btn = p.id === heroId ? at(angle - 0.45, 0.9) : at(angle - 0.2, 0.8);
        const info = seats.find((s) => s.id === p.id);
        const isHero = p.id === heroId;
        const st = stats?.[p.id];
        const action = actions[p.id];
        const isBtn = i === hand.config.buttonIndex;
        const showStreetBet = p.committedStreet > 0 && !p.folded && !hand.isComplete;
        const betKind = action?.kind ?? "blind";
        const betVerb = action?.verb ?? "Blind";
        const status = p.folded ? "Folded" : action?.kind === "check" ? "Check" : action?.kind === "allin" ? "All-in" : null;
        const showCards = isHero || !p.folded || reveal(p.id);
        const visibleHoleCards = isHero ? 2 : revealCards?.[p.id] ?? (reveal(p.id) ? 2 : 0);
        return (
          <div key={p.id}>
            <div
              className={`pseat ${isHero ? "hero" : ""} ${acting === p.id ? "acting" : ""} ${p.folded ? "folded" : ""} ${action?.kind === "raise" ? "raised" : ""} ${hand.isComplete && winners.has(p.id) ? "winner" : ""} ${marks?.[p.id] ? `marked-${marks[p.id].kind}` : ""}`}
              style={{ left: `${seat.x}%`, top: `${seat.y}%` }}
            >
              <div className={`pcards ${showCards ? "" : "mucked"}`}>
                {p.holeCards.map((c, j) => (
                  <CardView key={j} card={c} hidden={!isHero && j >= visibleHoleCards} size={isHero ? "md" : "sm"} animateDeal={!isHero && revealCards !== undefined && j === visibleHoleCards - 1 && visibleHoleCards > 0} />
                ))}
              </div>
              {(isHero || visibleHoleCards === 2) && p.holeCards.length === 2 && (
                <div className={`phand ${isHero ? "mine" : ""}`}>{handLabel(p.holeCards, hand.board)}</div>
              )}
              <div className="pinfo">
                {marks?.[p.id] && <div className={`pmark ${marks[p.id].kind}`}>{marks[p.id].text}</div>}
                <div className="pname">
                  <span className="pname-text" title={p.name}>
                    {p.name.includes(" ") ? (
                      <>
                        {p.name.slice(0, p.name.indexOf(" "))}{" "}
                        <span className="pname-last">{p.name.slice(p.name.indexOf(" ") + 1)}</span>
                        <span className="pname-initial">{p.name.charAt(p.name.indexOf(" ") + 1)}.</span>
                      </>
                    ) : p.name}
                  </span>
                  <span className="badge">{simple ? seatName(p.position) : p.position}</span>
                </div>
                <div className="pmeta">
                  <span
                    className="pstack-visual"
                    aria-label={`Tournament stack: ${fmt(p.stack)} chips (${(p.stack / hand.config.bigBlind).toFixed(1)} big blinds)`}
                    title={`${fmt(p.stack)} chips · ${(p.stack / hand.config.bigBlind).toFixed(1)} BB`}
                  >
                    <span
                      className="poker-stack"
                      aria-hidden="true"
                      data-height={
                        p.stack <= 0 ? "empty" :
                        p.stack / hand.config.bigBlind < 10 ? "short" :
                        p.stack / hand.config.bigBlind < 25 ? "medium" :
                        p.stack / hand.config.bigBlind < 75 ? "tall" : "deep"
                      }
                    >
                      <i /><i /><i /><i /><i />
                    </span>
                    <span className="pstack">{fmt(p.stack)}</span>
                  </span>
                  {status && <span className={`paction ${status === "Folded" ? "fold" : status === "Check" ? "check" : "allin"}`}>{status}</span>}
                </div>
                {((showStyles && info?.profile) || (hud && !isHero && st && st.hands > 0)) && (
                  <div className="pmeta pextra">
                    {showStyles && info?.profile && <span className="pstyle">{PROFILES[info.profile].label}</span>}
                    {hud && !isHero && st && st.hands > 0 && (
                      <span className="phud" title="VPIP / PFR · hands">
                        {Math.round((st.vpip / st.hands) * 100)}/{Math.round((st.pfr / st.hands) * 100)} · {st.hands}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
            {showStreetBet && (
              <div className={`pchip ${betKind}`} style={{ left: `${bet.x}%`, top: `${bet.y}%` }} title={`${betVerb} ${fmt(p.committedStreet)}`}>
                <span className="chip-stack" aria-hidden="true"><i /><i /><i /></span>
                <span className="pchip-verb">{betVerb}</span>
                <span className="pchip-amt">{fmt(p.committedStreet)}</span>
              </div>
            )}
            {isBtn && (
              <div className="dealer" style={{ left: `${btn.x}%`, top: `${btn.y}%` }} title="Dealer button">
                D
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
