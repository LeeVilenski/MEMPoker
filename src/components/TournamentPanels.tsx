"use client";

import {
  averageStack,
  currentLevel,
  dayOf,
  levelsLeftToday,
  formatMoney as fmt,
  heroAlive,
  levelHands,
  ordinal,
  results,
  standings,
  type TournamentState,
} from "@/tournament/field";
import { mRatio, zoneFor } from "@/tournament/structure";
import type { TableChanges } from "@/game/session";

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
  const hero = t.entrants[t.heroId];
  const table = t.tables.find((x) => x.id === hero?.tableId);
  const tableNumber = table ? (table.number ?? table.id + 1) : undefined;
  const seated = table?.seats.filter(Boolean).length ?? 0;
  const chipLeader = standings(t)[0];
  const latest = t.feed.at(-1);
  const recentUpdate = latest && latest.hand >= t.round - 1 ? latest : undefined;
  return (
    <div className="tbar tbar-compact" aria-label="Tournament status">
      {t.config.name && <b className="tbar-name">{t.config.name}</b>}
      {heroAlive(t) && tableNumber !== undefined && <span className="tbar-table"><b>Table {tableNumber.toLocaleString()}</b> · Seat {hero.seat + 1} · {seated}/{t.config.tableSize} seated</span>}
      {t.remaining <= t.config.tableSize && t.remaining > 2 && <span className="tbar-final-table">🏁 Final table · {t.remaining} players</span>}
      {t.remaining === 2 && <span className="tbar-heads-up">♛ Heads-up · 2 players</span>}
      {t.remaining === 1 && t.finished && <span className="tbar-champion">🏆 Champion crowned</span>}
      <span className="tbar-level"><b>Level {lv.level}</b> · {k(lv.sb)}/{k(lv.bb)} ante {k(lv.ante)}</span>
      <span className="tbar-field"><b>{t.remaining.toLocaleString()}</b>/{t.config.field.toLocaleString()} left</span>
      {chipLeader && <span className="tbar-leader" title="Current tournament chip leader">♛ {chipLeader.name} · {chipLeader.stack.toLocaleString()}</span> }
      {heroAlive(t) && <span className="tbar-hero">You: {(heroStack / lv.bb).toFixed(1)} BB · {rank ? ordinal(rank) : "—"}</span>}
      <span className={`zone ${zone.zone}`} title={zone.advice}>M {m.toFixed(1)}</span>
      <span className="tbar-next">Level ends in {handsLeft} hands</span>
      {t.config.breakEveryLevels && <span className="tbar-break-clock">Next break after Level {(Math.floor((t.levelIndex + 1) / t.config.breakEveryLevels) + 1) * t.config.breakEveryLevels}</span>}
      {t.config.levelsPerDay && (
        <span className="tbar-day" title="Live events play over several days: after the last level of the day everyone bags their chips">
          {t.dayBreak ? `End of Day ${t.dayBreak.day}` : `Day ${dayOf(t)} · ${levelsLeftToday(t) === 1 ? "last level today" : `${levelsLeftToday(t)} levels left today`}`}
        </span>
      )}
      {t.handForHand && <span className="tbar-alert" title="Every table plays one hand at a time until the bubble bursts">⏱ Hand-for-hand</span>}
      {heroAlive(t) && toMoney > 0 && toMoney <= Math.max(3, Math.round(paid * 0.1)) && (
        <span className="tbar-alert" title="Calls risking your stack need more equity now">🫧 Bubble · {toMoney} to money</span>
      )}
      {recentUpdate && <span className={`tbar-latest ${recentUpdate.kind}`} title={recentUpdate.text}>Latest · {recentUpdate.text}</span>}
      <details className="tbar-more">
        <summary>See more tournament details</summary>
        <div className="tbar-more-content">
          <span><b>Blinds:</b> The small blind is {lv.sb.toLocaleString()} and the big blind is {lv.bb.toLocaleString()}. These are forced bets that increase as the tournament progresses.</span>
          <span><b>Ante:</b> {lv.ante.toLocaleString()} chips are added to the pot every hand. In this tournament, the big blind pays the ante for the whole table.</span>
          {heroAlive(t) && <span><b>Your stack:</b> {heroStack.toLocaleString()} chips, worth {(heroStack / lv.bb).toFixed(1)} big blinds (often shortened to “BB”). This compares your chips with the size of the current big blind.</span>}
          <span><b>Stack health (M-ratio):</b> {m.toFixed(1)}. This estimates how many rounds of the table you could survive if you folded every hand, paying the blinds and ante each round. {zone.advice}</span>
          <span><b>Players remaining:</b> {t.remaining.toLocaleString()} of the original {t.config.field.toLocaleString()} players are still in the tournament.</span>
          <span><b>Paid places:</b> The first {paid.toLocaleString()} finishers receive prize money. {heroAlive(t) && toMoney > 0 ? `${toMoney.toLocaleString()} more players must be eliminated before the remaining players are guaranteed a prize.` : "The tournament has reached its paid places."}</span>
          {chipLeader && <span><b>Chip leader:</b> {chipLeader.name} has the largest stack, with {chipLeader.stack.toLocaleString()} chips.</span>}
          <span><b>Current level:</b> Level {lv.level} ends after {handsLeft} more hands. The blinds and ante increase at the next level.</span>
          {t.config.breakEveryLevels && <span><b>Next scheduled break:</b> After Level {(Math.floor((t.levelIndex + 1) / t.config.breakEveryLevels) + 1) * t.config.breakEveryLevels}.</span>}
          {t.config.levelsPerDay && <span><b>Tournament day:</b> {t.dayBreak ? `Day ${t.dayBreak.day} has ended.` : `Day ${dayOf(t)} is underway, with ${levelsLeftToday(t)} ${levelsLeftToday(t) === 1 ? "level" : "levels"} left today.`}</span>}
          {t.handForHand && <span><b>Hand-for-hand play:</b> Every table completes one hand before the next hand begins. This is used near the paid places so no table gets ahead of another.</span>}
          {t.remaining <= t.config.tableSize && t.remaining > 2 && <span><b>Final table:</b> Only {t.remaining} players remain, so everyone is now seated at the last table.</span>}
          {t.remaining === 2 && <span><b>Heads-up:</b> Only two players remain in the tournament.</span>}
          {t.remaining === 1 && t.finished && <span><b>Champion:</b> You have won the tournament.</span>}
          {heroAlive(t) && toMoney > 0 && toMoney <= Math.max(3, Math.round(paid * 0.1)) && <span><b>Approaching the paid places:</b> {toMoney} more players need to be eliminated before everyone left is guaranteed prize money.</span>}
          {recentUpdate && <span className={`tbar-latest ${recentUpdate.kind}`}><b>Latest update:</b> {recentUpdate.text}</span>}
        </div>
      </details>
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
          <b>Live tournament updates</b>
        </summary>
        <ul className="feed">
          {feed.map((f, i) => (
            <li key={i} className={f.kind}>
              <span className="muted">Hand {f.hand}</span> {f.text}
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
      <details open={t.remaining <= 9}>
        <summary>
          <b>{t.remaining <= 9 ? "Final table payout ladder" : "Payouts"}</b> · pool {fmt(t.config.field * t.config.buyIn, t.config.currency)}
        </summary>
        <table className="hud-table payout-ladder">
          <tbody>
            {t.prizes.slice(0, t.remaining <= 9 ? Math.min(9, t.remaining + 2) : 9).map((p, i) => (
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
  const final = results(t);
  return (
    <div className={`result tresult ${won ? "tresult-champion" : ""}`}>
      {t.finished && <div className="tournament-ceremony" role="status">
        <div className="ceremony-trophy" aria-hidden="true">{won ? "🏆" : "🎖️"}</div>
        <p className="ceremony-kicker">{won ? "TOURNAMENT CHAMPION" : "TOURNAMENT COMPLETE"}</p>
        <p className="big">{won ? "You won the tournament!" : `You finished ${ordinal(me.place!)} of ${t.config.field.toLocaleString()}`}</p>
        {won && <p className="ceremony-subtitle">{t.config.name ?? "The tournament"} · {t.config.field.toLocaleString()} entries</p>}
      </div>}
      {!t.finished && <p className="big">{`You finished ${ordinal(me.place!)} of ${t.config.field.toLocaleString()}`}</p>}
      <p className={prize > 0 ? "win" : "muted"}>
        {prize > 0 ? `Prize: ${fmt(prize, t.config.currency)} (${prize >= t.config.buyIn ? "+" : ""}${fmt(prize - t.config.buyIn, t.config.currency)} profit)` : `No cash this time (${t.prizes.length} paid)`}
      </p>
      {!t.finished ? (
        <button onClick={onWatch} disabled={simulating}>
          {simulating ? `Simulating… ${t.remaining} left` : "Watch the rest play out"}
        </button>
      ) : (
        <div className="final-results">
          <b>Final standings · {t.config.name ?? "Tournament"}</b>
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

const placeText = (n: number) => ordinal(n).replace(/^(\d+)/, (d) => Number(d).toLocaleString());

/** Who left and who sat down at your table since the last hand. */
export function TableNews({ changes, onClose, tableNumber, seat }: { changes: TableChanges; onClose: () => void; tableNumber?: number; seat?: number }) {
  const items: { icon: string; text: string; kind: string }[] = [];
  if (changes.redraw) items.push({ icon: "🎟️", text: `Day ${changes.redraw}: the tournament has redrawn its tables. You are now on Table ${(tableNumber ?? 1).toLocaleString()}, Seat ${seat ?? "—"}. New day, new opponents.`, kind: "move" });
  else if (changes.newTable) items.push({ icon: "🔀", text: `Your previous table has broken up. You are now on Table ${(tableNumber ?? 1).toLocaleString()}, Seat ${seat ?? "—"}.`, kind: "move" });
  const busted = [...changes.busted].sort((a, b) => b.place - a.place);
  const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : xs[0]);
  // One line each for a couple of players; a busy table gets one line for the lot.
  if (busted.length > 2) items.push({ icon: "💥", text: `${busted.length} players are out: ${list(busted.map((b) => `${b.name} (${placeText(b.place)})`))}`, kind: "out" });
  else for (const b of busted) items.push({ icon: "💥", text: `${b.name} is out in ${placeText(b.place)}`, kind: "out" });
  for (const m of changes.movedAway) items.push({ icon: "🚶", text: `${m.name} is moved to another table to balance the tables`, kind: "move" });
  const empty = changes.busted.length || changes.movedAway.length;
  if (changes.joined.length > 2) items.push({ icon: "🪑", text: `${changes.joined.length} new players sit down: ${list(changes.joined.map((j) => j.name))}`, kind: "in" });
  else for (const j of changes.joined) items.push({ icon: "🪑", text: `${j.name} sits down${empty ? " in an empty seat" : ""}`, kind: "in" });
  return (
    <div className="table-news" role="status">
      <ul>
        {items.map((x, i) => (
          <li key={i} className={x.kind} style={{ animationDelay: `${i * 120}ms` }}>
            <span aria-hidden="true">{x.icon}</span> {x.text}
          </li>
        ))}
      </ul>
      <button className="small ghost" onClick={onClose} aria-label="Dismiss">✕</button>
    </div>
  );
}

/** The end of a playing day: bag your chips and come back tomorrow. */
export function ScheduledBreak({ t, onResume }: { t: TournamentState; onResume: () => void }) {
  const b = t.scheduledBreak!;
  const lv = currentLevel(t);
  return (
    <div className="day-end scheduled-break" role="dialog" aria-label="Scheduled tournament break">
      <div className="day-end-bag" aria-hidden="true">☕</div>
      <h3>{b.durationMinutes}-minute tournament break</h3>
      <p className="muted">The tournament clock is paused. Players can leave the table, get refreshments and return before the next level.</p>
      <dl className="day-end-stats">
        <div><dt>Just completed</dt><dd><b>Level {b.afterLevel}</b></dd></div>
        <div><dt>Break length</dt><dd>{b.durationMinutes} minutes</dd></div>
        <div><dt>Players remaining</dt><dd>{t.remaining.toLocaleString()}</dd></div>
        <div><dt>Your stack</dt><dd>{t.entrants[t.heroId].stack.toLocaleString()} ({(t.entrants[t.heroId].stack / lv.bb).toFixed(1)} BB)</dd></div>
      </dl>
      <p>Play resumes at <b>Level {lv.level}</b>: blinds {lv.sb.toLocaleString()}/{lv.bb.toLocaleString()}, ante {lv.ante.toLocaleString()}.</p>
      <button onClick={onResume}>Resume tournament</button>
    </div>
  );
}

export function DayEnd({ t, onNextDay }: { t: TournamentState; onNextDay: () => void }) {
  const d = t.dayBreak!;
  const lv = currentLevel(t);
  const bustedToday = d.startRemaining - d.remaining;
  const bb = d.stack / lv.bb;
  return (
    <div className="day-end" role="dialog" aria-label={`End of Day ${d.day}`}>
      <div className="day-end-bag" aria-hidden="true">💰</div>
      <h3>End of Day {d.day}</h3>
      <p className="muted">Play stops for the night. Everyone counts their chips into a bag, writes the number on it, and seals it for tomorrow.</p>
      <dl className="day-end-stats">
        <div><dt>You bag</dt><dd><b>{d.stack.toLocaleString()}</b> chips</dd></div>
        <div><dt>Chip counts</dt><dd>{placeText(d.rank)} of {d.remaining.toLocaleString()}</dd></div>
        <div><dt>Average stack</dt><dd>{Math.round(d.average).toLocaleString()} ({d.stack >= d.average ? `you're ${(d.stack / d.average).toFixed(1)}× average` : `you're at ${Math.round((d.stack / d.average) * 100)}% of average`})</dd></div>
        <div><dt>Out today</dt><dd>{bustedToday.toLocaleString()} players</dd></div>
      </dl>
      <p>
        Tomorrow seats are redrawn, so you&apos;ll start at a new table. Day {d.day + 1} starts at <b>level {lv.level}</b>: blinds {lv.sb.toLocaleString()}/{lv.bb.toLocaleString()}, ante {lv.ante.toLocaleString()}. Your stack is {bb.toFixed(0)} big blinds there.
      </p>
      <button onClick={onNextDay}>Start Day {d.day + 1}</button>
    </div>
  );
}
