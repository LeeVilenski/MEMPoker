"use client";

import { useState } from "react";
import { PROFILES } from "@/ai/profiles";
import { describeTendencies, type PlayerStats } from "@/ai/tracker";
import type { SeatInfo } from "@/game/session";

const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : "–");

export function StatsPanel({
  stats,
  seats,
  heroId,
  tableSize,
  stylesShown,
}: {
  stats: Record<string, PlayerStats>;
  seats: SeatInfo[];
  heroId: string;
  tableSize: number;
  stylesShown: boolean;
}) {
  const [reveal, setReveal] = useState(stylesShown);
  const me = describeTendencies(stats[heroId], tableSize);
  const bots = seats.filter((s) => !s.isHuman);

  return (
    <section className="panel">
      <details open>
        <summary>
          <b>How the table reads you</b> · {me.headline}
        </summary>
        <ul className="steps">
          {me.lines.map((l, i) => (
            <li key={i}>{l}</li>
          ))}
        </ul>
      </details>

      <details>
        <summary>
          <b>Opponents</b> · stats and styles
        </summary>
        <table className="hud-table">
          <thead>
            <tr>
              <th>Player</th>
              <th title="Voluntarily put money in pot">VPIP</th>
              <th title="Pre-flop raise">PFR</th>
              <th title="Aggression factor: bets+raises ÷ calls, after the flop">AF</th>
              <th title="Fold to a bet after the flop">Fold</th>
              <th>Hands</th>
            </tr>
          </thead>
          <tbody>
            {bots.map((b) => {
              const s = stats[b.id];
              return (
                <tr key={b.id}>
                  <td>{b.name}</td>
                  <td>{s ? pct(s.vpip, s.hands) : "–"}</td>
                  <td>{s ? pct(s.pfr, s.hands) : "–"}</td>
                  <td>{s && s.postCalls ? (s.postBetsRaises / s.postCalls).toFixed(1) : s?.postBetsRaises ? "∞" : "–"}</td>
                  <td>{s ? pct(s.foldedToBet, s.facedBet) : "–"}</td>
                  <td>{s?.hands ?? 0}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted tiny">
          Tight players have low VPIP; aggressive ones have high PFR and AF. Solid 6-max is roughly 22–28 VPIP, 17–22 PFR, AF 2–3.
        </p>
        {!reveal ? (
          <button className="small ghost" onClick={() => setReveal(true)}>
            I&apos;ve made my guesses: reveal styles
          </button>
        ) : (
          <ul className="styles">
            {bots.map((b) => {
              const p = PROFILES[b.profile ?? "tag"];
              return (
                <li key={b.id}>
                  <b>{b.name}</b>: {p.label}. {p.description} <span className="muted">How to beat them: {p.exploit}</span>
                </li>
              );
            })}
          </ul>
        )}
      </details>
    </section>
  );
}
