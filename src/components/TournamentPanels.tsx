"use client";

import {
  averageStack,
  currentLevel,
  formatMoney as fmt,
  heroAlive,
  levelHands,
  ordinal,
  results,
  standings,
  type TournamentState,
} from "@/tournament/field";
import { mRatio, zoneFor } from "@/tournament/structure";

const k = (x: number) => (x >= 1e6 ? `${(x / 1e6).toFixed(1)}m` : x >= 1e4 ? `${(x / 1e3).toFixed(1)}k` : x.toLocaleString());

/** Level, field and your stack health, shown above the table. */
export function TournamentBar({ t, heroStack }: { t: TournamentState; heroStack: number }) {
  const lv = currentLevel(t);
  const handsLeft = levelHands(t) - t.handsAtLevel;
  const paid = t.prizes.length;
  const m = mRatio(heroStack, lv);
  const zone = zoneFor(m);
  const rank = standings(t).findIndex((e) => e.id === t.heroId) + 1;
  const toMoney = t.remaining - paid;
  return (
    <div className="tbar">
      {t.config.name && <div className="tbar-name">{t.config.name}</div>}
      <div className="tbar-row">
        <span>
          <b>Level {lv.level}</b> · {k(lv.sb)}/{k(lv.bb)} ante {k(lv.ante)}
        </span>
        <span className="muted">next level in {handsLeft}</span>
      </div>
      <div className="tbar-row">
        <span>
          {t.remaining.toLocaleString()}/{t.config.field.toLocaleString()} left · {paid.toLocaleString()} paid
        </span>
        <span className="muted">avg {k(Math.round(averageStack(t)))}</span>
      </div>
      {heroAlive(t) && (
        <div className="tbar-row">
          <span>
            You: {(heroStack / lv.bb).toFixed(1)} BB · {rank ? `${ordinal(rank)} in chips` : ""}
          </span>
          <span className={`zone ${zone.zone}`} title={zone.advice}>
            M {m.toFixed(1)}
          </span>
        </div>
      )}
      {t.handForHand && <div className="hfh">⏱ Hand-for-hand: every table plays one hand at a time until the bubble bursts.</div>}
      {heroAlive(t) && toMoney > 0 && toMoney <= Math.max(3, Math.round(paid * 0.1)) && (
        <div className="bubble-alert">
          🫧 On the bubble: {toMoney} more {toMoney === 1 ? "bust" : "busts"} until the money. Calls risking your stack need more equity now.
        </div>
      )}
      {heroAlive(t) && <div className={`zone-advice ${zone.zone}`}>{zone.advice}</div>}
    </div>
  );
}

/** Your stack vs the average over the tournament. */
function StackChart({ t }: { t: TournamentState }) {
  const h = t.history;
  if (h.length < 2) return null;
  const W = 320;
  const H = 120;
  const max = Math.max(...h.map((p) => Math.max(p.stack, p.avg))) * 1.05;
  const x = (i: number) => (i / (h.length - 1)) * W;
  const y = (v: number) => H - (v / max) * H;
  const line = (f: (p: (typeof h)[number]) => number) => h.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(f(p)).toFixed(1)}`).join(" ");
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Your stack compared with the average stack">
        <path d={line((p) => p.avg)} className="avg-line" />
        <path d={line((p) => p.stack)} className="stack-line" />
      </svg>
      <figcaption className="muted tiny">
        <span className="key stack" /> your stack <span className="key avg" /> average stack · over {h.length - 1} hands
      </figcaption>
    </figure>
  );
}

export function TournamentPanel({ t }: { t: TournamentState }) {
  const top = standings(t).slice(0, 10);
  const heroRank = standings(t).findIndex((e) => e.id === t.heroId);
  const feed = [...t.feed].reverse().slice(0, 12);
  return (
    <section className="panel">
      <details open>
        <summary>
          <b>Tournament feed</b>
        </summary>
        <ul className="feed">
          {feed.map((f, i) => (
            <li key={i} className={f.kind}>
              <span className="muted">#{f.hand}</span> {f.text}
            </li>
          ))}
        </ul>
      </details>
      <details>
        <summary>
          <b>Your stack over time</b>
        </summary>
        <StackChart t={t} />
      </details>
      <details>
        <summary>
          <b>Chip counts</b>
        </summary>
        <ol className="standings">
          {top.map((e) => (
            <li key={e.id} className={e.id === t.heroId ? "me" : ""}>
              {e.name} <span className="muted">{k(e.stack)}</span>
            </li>
          ))}
        </ol>
        {heroRank >= 10 && (
          <p className="muted tiny">
            You: {ordinal(heroRank + 1)} with {k(t.entrants[t.heroId].stack)}
          </p>
        )}
      </details>
      <details>
        <summary>
          <b>Payouts</b> · pool {fmt(t.config.field * t.config.buyIn, t.config.currency)}
        </summary>
        <table className="hud-table">
          <tbody>
            {t.prizes.slice(0, 9).map((p, i) => (
              <tr key={i}>
                <td>{ordinal(i + 1)}</td>
                <td>{fmt(p, t.config.currency)}</td>
              </tr>
            ))}
            {t.prizes.length > 9 && (
              <tr>
                <td>
                  {ordinal(10)}–{ordinal(t.prizes.length)}
                </td>
                <td>
                  {fmt(t.prizes[t.prizes.length - 1], t.config.currency)} – {fmt(t.prizes[9], t.config.currency)}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </details>
    </section>
  );
}

/** Shown when you're out (or have won). */
export function TournamentResult({
  t,
  simulating,
  onWatch,
  onNew,
}: {
  t: TournamentState;
  simulating: boolean;
  onWatch: () => void;
  onNew: () => void;
}) {
  const me = t.entrants[t.heroId];
  const prize = me.prize ?? 0;
  const won = me.place === 1;
  const final = results(t).slice(0, 9);
  return (
    <div className="result tresult">
      <p className="big">{won ? "🏆 You won the tournament!" : `You finished ${ordinal(me.place!)} of ${t.config.field.toLocaleString()}`}</p>
      <p className={prize > 0 ? "win" : "muted"}>
        {prize > 0 ? `Prize: ${fmt(prize, t.config.currency)} (${prize >= t.config.buyIn ? "+" : ""}${fmt(prize - t.config.buyIn, t.config.currency)} profit)` : `No cash this time (${t.prizes.length} paid)`}
      </p>
      {!t.finished ? (
        <button onClick={onWatch} disabled={simulating}>
          {simulating ? `Simulating… ${t.remaining} left` : "Watch the rest play out"}
        </button>
      ) : (
        <div className="final-results">
          <b>Final results</b>
          <ol>
            {final.map((e) => (
              <li key={e.id} className={e.id === t.heroId ? "me" : ""}>
                {e.name} <span className="muted">{fmt(e.prize ?? 0, t.config.currency)}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      <button className="small" onClick={onNew}>
        New tournament
      </button>
    </div>
  );
}
