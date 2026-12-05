"use client";

import { useEffect, useMemo, useState } from "react";
import { PROFILES } from "@/ai/profiles";
import type { Thought } from "@/ai/rangeBot";
import { prettyCard } from "@/engine/cards";
import { helpSplit, HERO_ID, heroBust, serializeSessionSave, tournamentSeats } from "@/game/session";
import { formatMoney, heroAlive, levelHands, ordinal } from "@/tournament/field";
import { DayEnd, ScheduledBreak, TableNews, TournamentBar, TournamentPanel, TournamentResult } from "./TournamentPanels";
import { useSession } from "@/game/useSession";
import { download, exportJson, exportText } from "@/lib/export";
import { Controls } from "./Controls";
import { CoachCard } from "./CoachCard";
import { HandHelper, HelperToggle } from "./HandHelper";
import { LessonBox } from "./LessonBox";
import { QuizPanel } from "./QuizPanel";
import { sessionLessons } from "@/ai/lessons";
import { HandExport } from "./HandExport";
import { keyDecision } from "@/ai/coach";
import { HandLog } from "./HandLog";
import { ReviewViewer } from "./ReviewViewer";
import { Setup } from "./Setup";
import { StatsPanel } from "./StatsPanel";
import { Table } from "./Table";
import { CloudSaveButton } from "./CloudSaveButton";

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");

function SessionLearningPanel({ reviews }: { reviews: Record<number, import("@/ai/coach").HandReview> }) {
  const decisions = Object.values(reviews).flatMap((r) => r.decisions);
  if (!decisions.length) return null;
  const good = decisions.filter((d) => d.verdict === "good").length;
  const needsWork = decisions.filter((d) => d.verdict === "small-mistake" || d.verdict === "mistake");
  const byStreet = new Map<string, number>();
  for (const d of needsWork) byStreet.set(d.street, (byStreet.get(d.street) ?? 0) + 1);
  const focus = [...byStreet.entries()].sort((a, b) => b[1] - a[1])[0];
  const pct = Math.round((good / decisions.length) * 100);
  const lessons = sessionLessons(reviews);

  return (
    <details className="panel learning-panel">
      <summary>Session learning · {Object.keys(reviews).length} hands reviewed</summary>
      <div className="learning-panel-content">
      <div className="learning-stats">
        <div><b>{Object.keys(reviews).length}</b><span>hands reviewed</span></div>
        <div><b>{decisions.length}</b><span>decisions assessed</span></div>
        <div><b>{pct}%</b><span>rated good</span></div>
      </div>
      {focus ? (
        <p><b>Suggested focus:</b> {focus[0] === "preflop" ? "Pre-flop choices" : `Your decisions on the ${focus[0]}`} account for the most decisions marked for improvement ({focus[1]} so far). Look for the same situation in your next hands.</p>
      ) : (
        <p>No repeated decision leak is showing yet. Keep reviewing; a larger sample makes patterns more meaningful.</p>
      )}
      {lessons.length > 0 && (
        <div className="session-lessons">
          <h3>Lessons this session</h3>
          {lessons.slice(0, 4).map((l) => (
            <div key={l.concept} className="session-lesson">
              <p>
                <b>{l.lesson.title}</b>{" "}
                <span className={l.missed ? "flag" : "muted"}>
                  {l.good} right{l.missed ? `, ${l.missed} missed` : ""}
                </span>
              </p>
              {l.missed > 0 && <LessonBox lesson={l.lesson} label="Here's the idea again" />}
            </div>
          ))}
        </div>
      )}
      <p className="muted tiny">These are coaching estimates, not a score of how lucky you were. A sound decision can lose a pot.</p>
      </div>
    </details>
  );
}

export default function Game() {
  const g = useSession();
  const [inSetup, setInSetup] = useState(true);
  const [viewing, setViewing] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [mainTab, setMainTab] = useState<"play" | "hand" | "coaching" | "stats" | "history">("play");
  const [menuOpen, setMenuOpen] = useState(false);
  const [showdownPresentation, setShowdownPresentation] = useState<{
    handNumber: number;
    phase: "announcement" | "players" | "board" | "result";
    revealedCards: Record<string, number>;
    revealIndex: number;
    boardCount: number;
  } | null>(null);
  const currentHand = g.session?.hand;

  // Dramatic reveals are presentation-only: the engine has already resolved the hand.
  useEffect(() => {
    if (!currentHand?.isComplete) {
      setShowdownPresentation(null);
      return;
    }
    const allIn = currentHand.log.some((entry) => (entry.kind === "action" || entry.kind === "blind") && entry.isAllIn);
    const showdownCount = currentHand.log.filter((entry) => entry.kind === "showdown").length;
    if (!allIn || showdownCount < 2 || currentHand.board.length < 3) {
      setShowdownPresentation(null);
      return;
    }
    setShowdownPresentation({
      handNumber: currentHand.config.handNumber,
      phase: "announcement",
      revealedCards: {},
      revealIndex: 0,
      boardCount: 0,
    });
  }, [currentHand]);

  useEffect(() => {
    if (!showdownPresentation || !currentHand || showdownPresentation.handNumber !== currentHand.config.handNumber) return;
    const showdownPlayers = currentHand.log.filter((entry) => entry.kind === "showdown");
    const totalHoleCards = showdownPlayers.length * 2;
    let delay = 0;
    const advance = () => {
      setShowdownPresentation((state) => {
        if (!state) return state;
        if (state.phase === "announcement") return { ...state, phase: "players" };
        if (state.phase === "players") {
          if (state.revealIndex < totalHoleCards) {
            const player = showdownPlayers[Math.floor(state.revealIndex / 2)];
            const cardCount = (state.revealIndex % 2) + 1;
            return {
              ...state,
              revealIndex: state.revealIndex + 1,
              revealedCards: { ...state.revealedCards, [player.playerId]: cardCount },
            };
          }
          return { ...state, phase: "board" };
        }
        if (state.boardCount < currentHand.board.length) return { ...state, boardCount: state.boardCount + 1 };
        if (state.phase === "board") return { ...state, phase: "result" };
        return null;
      });
    };
    if (showdownPresentation.phase === "announcement") delay = 1500;
    else if (showdownPresentation.phase === "players") delay = 700;
    else if (showdownPresentation.phase === "board") delay = 750;
    else delay = 2800;
    const timer = window.setTimeout(advance, delay);
    return () => window.clearTimeout(timer);
  }, [showdownPresentation, currentHand]);

  // Space advances a completed hand, but never hijacks typing or normal button activation.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Mobile is touch-first: do not bind the desktop Space shortcut there.
      if (window.matchMedia("(max-width: 700px), (pointer: coarse)").matches) return;
      if (event.code !== "Space" || event.repeat || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (
        target.isContentEditable ||
        ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(target.tagName) ||
        target.closest('[role="button"]')
      )) return;

      const current = g.session;
      if (!current?.hand?.isComplete || current.seedRevealed || current.roundPending || inSetup || viewing !== null) return;
      if (current.tournament) {
        if (!heroAlive(current.tournament) || current.tournament.finished || current.tournament.scheduledBreak || current.tournament.dayBreak) return;
      } else if (heroBust(current)) {
        return;
      }

      event.preventDefault();
      g.nextHand();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [g.session, g.nextHand, inSetup, viewing]);
  const tournament = g.session?.tournament;
  // Recomputed only when the field changes (players moving tables / busting).
  const tSeats = useMemo(() => (tournament ? tournamentSeats(tournament) : null), [tournament?.config.seed, tournament?.remaining]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!g.loaded) return <main className="wrap">Loading…</main>;
  const session = g.session;

  if (inSetup || !session || !session.hand) {
    return (
      <Setup
        saved={session}
        onResume={() => setInSetup(false)}
        onLoadSave={(saved) => {
          g.restore(saved);
          setInSetup(false);
          setViewing(null);
          setMainTab("play");
        }}
        onStart={(settings) => {
          g.start(settings);
          setInSetup(false);
          setViewing(null);
        }}
      />
    );
  }

  const hand = session.hand;
  const t = session.tournament;
  const seats = tSeats ?? session.seats;
  // Tournaments: tag seats with who just sat down, and, once the round is done, who busted this hand.
  const seatMarks: Record<string, { kind: "new" | "out"; text: string }> = {};
  if (t) {
    if (session.tableChanges?.handNumber === hand.config.handNumber && !hand.isComplete)
      for (const j of session.tableChanges.joined) seatMarks[j.id] = { kind: "new", text: "New" };
    if (hand.isComplete && !session.roundPending)
      for (const p of hand.players) {
        const place = t.entrants[p.id]?.place;
        if (place !== undefined && p.id !== HERO_ID) seatMarks[p.id] = { kind: "out", text: `Out · ${ordinal(place).replace(/^(\d+)/, (d) => Number(d).toLocaleString())}` };
      }
  }
  const thoughtsFor = (n: number): Record<number, Thought> => session.thoughts[n] ?? {};
  const actor = hand.toAct !== null ? hand.players[hand.toAct] : null;
  const hero = hand.players.find((p) => p.id === HERO_ID)!;
  const myTurn = actor?.id === HERO_ID;
  const ended = session.seedRevealed;
  const sessionNet = session.match.hands.reduce((t, h) => t + (h.result?.net[HERO_ID] ?? 0), 0);
  const shown = new Set(hand.log.filter((e) => e.kind === "showdown").map((e) => (e as { playerId: string }).playerId));
  const activeShowdown = showdownPresentation?.handNumber === hand.config.handNumber ? showdownPresentation : null;
  const showdownEntries = hand.log.filter((entry) => entry.kind === "showdown");
  const lastRevealedPlayer = activeShowdown && activeShowdown.revealIndex > 0
    ? showdownEntries[Math.ceil(activeShowdown.revealIndex / 2) - 1]
    : null;
  const review = session.reviews[hand.config.handNumber];
  const completed = [...session.match.hands].reverse();
  const simple = session.settings.explain !== "detailed";
  const keyOf = (r: import("@/ai/coach").HandReview) => keyDecision(r);
  const summaryOf = (r?: { summary: string; plainSummary?: string }) => (r ? (simple && r.plainSummary ? r.plainSummary : r.summary) : "");

  const exportInput = () => ({
    match: session.match,
    heroId: HERO_ID,
    botReasons: Object.fromEntries(
      Object.entries(session.thoughts).map(([n, byIdx]) => [n, Object.fromEntries(Object.entries(byIdx).map(([i, t]) => [i, t.summary]))]),
    ) as Record<number, Record<number, string>>,
    reviews: session.reviews,
    seedRevealed: session.seedRevealed,
    rebuys: session.rebuys,
    header: t
      ? [
          `Format: ${t.config.name ? `${t.config.name} (simulated), ` : ""}tournament, ${t.config.field} players, ${t.config.tableSize}-max tables, buy-in ${formatMoney(t.config.buyIn, t.config.currency)}, ${t.prizes.length} paid`,
          `Starting stack ${t.config.startingStack.toLocaleString()}; blinds 100/200 with a big-blind ante, rising every ${levelHands(t)} hands`,
          heroAlive(t)
            ? `Status: still in, ${t.remaining} left`
            : `Result: finished ${ordinal(t.entrants[t.heroId].place!)}, won ${formatMoney(t.entrants[t.heroId].prize ?? 0, t.config.currency)}`,
          "Hands below are only those played at my table.",
        ]
      : ["Format: cash game, blinds 5/10"],
    opponents: (t ? [] : session.seats)
      .filter((s) => !s.isHuman)
      .map((s) => (session.settings.showStyles || ended ? `${s.name} (${PROFILES[s.profile ?? "tag"].label})` : s.name)),
  });

  if (viewing !== null) {
    const h = session.match.hands.find((x) => x.config.handNumber === viewing);
    if (h) {
      return (
        <main className="wrap">
          <ReviewViewer
            hand={h}
            heroId={HERO_ID}
            seats={seats}
            thoughts={thoughtsFor(viewing)}
            review={session.reviews[viewing]}
            simple={simple}
            onClose={() => setViewing(null)}
          />
        </main>
      );
    }
  }

  const awards = hand.log.filter((e) => e.kind === "award") as Extract<(typeof hand.log)[number], { kind: "award" }>[];
  const nameOf = (id: string) => hand.players.find((p) => p.id === id)?.name ?? id;

  return (
    <main className="wrap game-shell">
      <header className="top">
        <h1>MEMPoker</h1>
        <div className="game-header-actions">
          <span className="muted game-session-summary">
            {t ? (
              <>Tournament · hand {hand.config.handNumber}</>
            ) : (
              <>
                #{hand.config.handNumber} · {session.settings.players}-max · {hand.config.smallBlind}/{hand.config.bigBlind} ·{" "}
                <span className={sessionNet > 0 ? "win" : sessionNet < 0 ? "loss" : ""}>
                  {sessionNet >= 0 ? "+" : ""}
                  {(sessionNet / hand.config.bigBlind).toFixed(1)} BB
                </span>
              </>
            )}
          </span>
          <button
            type="button"
            className="small ghost save-game-button"
            onClick={() => download(`mempoker-save-hand-${hand.config.handNumber}-${stamp()}.json`, serializeSessionSave(session), "application/json")}
            title="Download a complete save file that you can load later or on another device"
          >
            Save game
          </button>
          <CloudSaveButton session={session} />
          <div className="section-menu-wrap">
            <button
              type="button"
              className="small ghost section-menu-trigger"
              aria-label="Open game sections"
              aria-expanded={menuOpen}
              aria-controls="game-section-menu"
              onClick={() => setMenuOpen((open) => !open)}
            >
              <span aria-hidden="true">☰</span>
              <span>Menu</span>
            </button>
            {menuOpen && (
              <nav id="game-section-menu" className="section-menu" aria-label="Game sections">
                <button type="button" className={mainTab === "play" ? "active" : ""} onClick={() => { setMainTab("play"); setMenuOpen(false); }}>
                  <span>Play</span><small>Table and actions</small>
                </button>
                <button type="button" className={mainTab === "hand" ? "active" : ""} onClick={() => { setMainTab("hand"); setMenuOpen(false); }}>
                  <span>Hand feed</span><small>What happened this hand</small>
                </button>
                <button type="button" className={mainTab === "coaching" ? "active" : ""} onClick={() => { setMainTab("coaching"); setMenuOpen(false); }}>
                  <span>Coaching</span><small>Review decisions</small>
                </button>
                <button type="button" className={mainTab === "stats" ? "active" : ""} onClick={() => { setMainTab("stats"); setMenuOpen(false); }}>
                  <span>{t ? "Tournament" : "Stats"}</span><small>{t ? "Field and learning" : "Your performance"}</small>
                </button>
                <button type="button" className={mainTab === "history" ? "active" : ""} onClick={() => { setMainTab("history"); setMenuOpen(false); }}>
                  <span>History</span><small>Past hands and export</small>
                </button>
              </nav>
            )}
          </div>
        </div>
      </header>



      {mainTab === "play" && (
        <section className="game-tab-panel play-panel" role="tabpanel">
          {t && <TournamentBar t={t} heroStack={t.entrants[HERO_ID].stack} />}
          {t && session.tableChanges?.handNumber === hand.config.handNumber && !hand.isComplete && (
            <TableNews changes={session.tableChanges} onClose={g.dismissTableNews} tableNumber={t.tables.find((table) => table.id === t.entrants[HERO_ID].tableId)?.number ?? t.entrants[HERO_ID].tableId + 1} seat={t.entrants[HERO_ID].seat + 1} />
          )}
          <div className="play-workspace">
            <div className="play-main">
              <Table
                marks={seatMarks}
                hand={hand}
                heroId={HERO_ID}
                seats={seats}
                reveal={(id) => activeShowdown ? false : shown.has(id)}
                revealCards={activeShowdown?.revealedCards}
                boardVisibleCount={activeShowdown ? activeShowdown.boardCount : hand.board.length}
                stats={g.stats}
                showStyles={session.settings.showStyles}
                hud={session.settings.hud}
                simple={simple}
              />
              {activeShowdown && (
                <div className={`showdown-banner ${activeShowdown.phase} ${activeShowdown.phase === "result" && t && !heroAlive(t) ? "elimination" : ""}`} role="status" aria-live="polite">
                  <span className="showdown-kicker">
                    {activeShowdown.phase === "announcement" ? "THE MOMENT OF TRUTH" : activeShowdown.phase === "players" ? "SHOWDOWN" : activeShowdown.phase === "board" ? "THE BOARD" : t && !heroAlive(t) ? "TOURNAMENT ELIMINATION" : "HAND RESULT"}
                  </span>
                  <strong>
                    {activeShowdown.phase === "announcement" ? "ALL IN" : activeShowdown.phase === "players" ? lastRevealedPlayer?.description ?? "Revealing the hands" : activeShowdown.phase === "board" ? activeShowdown.boardCount < 3 ? "The flop" : activeShowdown.boardCount === 3 ? "The turn" : activeShowdown.boardCount === 4 ? "The river" : "The winner is…" : t && !heroAlive(t) ? "YOU'RE ELIMINATED" : awards.length ? awards.map((a) => a.playerId === HERO_ID ? "YOU WIN" : `${nameOf(a.playerId)} WINS`).join(" · ") : "SHOWDOWN COMPLETE"}
                  </strong>
                  <span className="showdown-sub">
                    {activeShowdown.phase === "announcement" ? "No more decisions. The cards will decide it." : activeShowdown.phase === "players" ? lastRevealedPlayer?.playerId === HERO_ID ? "Your hand" : lastRevealedPlayer?.playerId ? nameOf(lastRevealedPlayer.playerId) : "Players reveal their cards" : activeShowdown.phase === "board" ? activeShowdown.boardCount < 5 ? "One card at a time." : "The result is in." : t && !heroAlive(t) ? `Finished ${ordinal(t.entrants[HERO_ID].place ?? t.remaining + 1)} · tournament over` : awards.map((a) => `${a.amount.toLocaleString()} to ${a.playerId === HERO_ID ? "you" : nameOf(a.playerId)}`).join(" · ")}
                  </span>
                  {activeShowdown.phase !== "result" && <button type="button" className="showdown-skip" onClick={() => setShowdownPresentation(null)}>Skip reveal</button>}
                </div>
              )}

              <div className="mobile-hand-helper" aria-label="Hand coaching">
                {myTurn ? (
                  <HandHelper mode={session.settings.helper} assist={g.assist} onMode={g.setHelper} />
                ) : hand.isComplete && review ? (
                  <details className="post-hand-coaching mobile-coach-review" aria-live="polite">
                    <summary><span className="coach-summary">🎓 {summaryOf(review)}</span><span className="muted tiny">Expand coaching</span></summary>
                    {simple && keyOf(review)?.coaching && <CoachCard d={keyOf(review)!} showStreet compact />}
                    {review.shown?.map((line) => <p key={line} className="muted tiny">{line}</p>)}
                  </details>
                ) : (
                  <p className="mobile-coach-waiting muted">
                    {actor ? `${actor.name} is thinking. Your turn will appear here when the action reaches you.` : "The hand is in progress."}
                  </p>
                )}
              </div>

              <section className="controls">
            {ended ? (
              <div className="result">
                <p className="big">Session ended</p>
                <button onClick={() => setInSetup(true)}>New session</button>
              </div>
            ) : t && hand.isComplete && session.roundPending ? (
              <div className="result">
                {review && <p className="coach-summary">🎓 {summaryOf(review)}</p>}
                <p className="muted waiting">The other {Math.max(0, t.tables.length - 1).toLocaleString()} tables are finishing their hands…</p>
              </div>
            ) : t && hand.isComplete && t.scheduledBreak && heroAlive(t) ? (
              <>
                {review && <p className="coach-summary">🎓 {summaryOf(review)}</p>}
                <ScheduledBreak t={t} onResume={g.resumeBreak} />
              </>
            ) : t && hand.isComplete && t.dayBreak && heroAlive(t) ? (
              <>
                {review && <p className="coach-summary">🎓 {summaryOf(review)}</p>}
                <DayEnd t={t} onNextDay={g.nextDay} />
              </>
            ) : t && hand.isComplete && (!heroAlive(t) || t.finished) ? (
              <>
                {review && <p className="coach-summary">🎓 {summaryOf(review)}</p>}
                <TournamentResult t={t} simulating={g.simulating} onWatch={g.watchRest} onNew={() => setInSetup(true)} />
                <button className="small" onClick={() => setViewing(hand.config.handNumber)}>Step through the last hand</button>
              </>
            ) : hand.isComplete ? (
              <div className="result">
                <p className="result-line">
                  {awards.map((a, i) => (
                    <span key={i}>
                      {a.playerId === HERO_ID ? "You win" : `${nameOf(a.playerId)} wins`} {a.amount.toLocaleString()}
                      {a.description ? ` with ${a.description}` : ""}
                      {i < awards.length - 1 ? " · " : ""}
                    </span>
                  ))}
                  <span className={`result-net ${hand.result!.net[HERO_ID] > 0 ? "win" : hand.result!.net[HERO_ID] < 0 ? "loss" : "muted"}`}>
                    {hand.result!.net[HERO_ID] > 0 ? `+${hand.result!.net[HERO_ID].toLocaleString()}` : hand.result!.net[HERO_ID] < 0 ? `−${(-hand.result!.net[HERO_ID]).toLocaleString()}` : "±0"}
                  </span>
                </p>
                <div className="row">
                  <button className="small" onClick={() => setViewing(hand.config.handNumber)}>Review hand</button>
                  {heroBust(session) ? <button onClick={g.rebuy}>Rebuy &amp; continue</button> : <button onClick={g.nextHand}>Next hand</button>}
                </div>
                <div className="desktop-result-review">
                  {!review ? (
                    <p className="muted">Coach is reviewing…</p>
                  ) : (
                    <details className="post-hand-coaching">
                      <summary><span className="coach-summary">🎓 {summaryOf(review)}</span><span className="muted tiny">Expand coaching</span></summary>
                      {simple && keyOf(review)?.coaching && <CoachCard d={keyOf(review)!} showStreet compact />}
                      {review.shown?.map((line) => <p key={line} className="muted tiny">{line}</p>)}
                    </details>
                  )}
                </div>
              </div>
            ) : myTurn ? (
              <>
                <Controls hand={hand} onAct={g.act} step={hand.config.smallBlind} />
              </>
            ) : (
              <p className="muted waiting">
                {hero.folded ? "You folded. Watching the rest of the hand…" : actor ? `${actor.name} is thinking…` : ""}
              </p>
            )}
              </section>
            </div>

            <aside className="play-coach-panel" aria-label="Live coaching">
              <div className="play-coach-heading">
                <span aria-hidden="true">🧭</span>
                <div>
                  <h2>Coach</h2>
                  <p className="muted tiny">{myTurn ? "Help with your decision" : hand.isComplete ? "Review this hand" : "Live table guidance"}</p>
                </div>
              </div>
              {myTurn ? (
                <HandHelper mode={session.settings.helper} assist={g.assist} onMode={g.setHelper} />
              ) : hand.isComplete && review ? (
                <details className="play-coach-review post-hand-coaching">
                  <summary><span className="coach-summary">🎓 {summaryOf(review)}</span><span className="muted tiny">Expand coaching</span></summary>
                  {simple && keyOf(review)?.coaching && <CoachCard d={keyOf(review)!} showStreet compact />}
                  {review.shown?.map((line) => <p key={line} className="muted tiny">{line}</p>)}
                </details>
              ) : (
                <div className="play-coach-waiting">
                  <p>{actor ? `${actor.name} is thinking. The table will return to you when the action reaches your seat.` : "The hand is in progress."}</p>
                  <p className="muted tiny">When it is your turn, this panel will show your hand strength, the price to continue and the coach’s suggested action.</p>
                </div>
              )}
            </aside>
          </div>
        </section>
      )}

      {mainTab === "hand" && (
        <section className="game-tab-panel" role="tabpanel">
          <div className="log-head">
            <h2>This hand · #{hand.config.handNumber}</h2>
            <div className="explain-toggle" role="group" aria-label="Explanations">
              <button className={`small ${simple ? "on" : ""}`} onClick={() => g.setExplain("simple")}>Plain English</button>
              <button className={`small ${!simple ? "on" : ""}`} onClick={() => g.setExplain("detailed")}>Detailed</button>
            </div>
            <div className="explain-toggle" aria-label="Hand helper on your turn">
              <span className="muted tiny">Hand helper</span>
              <HelperToggle mode={session.settings.helper} onChange={g.setHelper} />
            </div>
          </div>
          <HandLog h={hand} thoughts={hand.isComplete ? thoughtsFor(hand.config.handNumber) : {}} review={hand.isComplete ? review : undefined} simple={simple} heroId={HERO_ID} />
        </section>
      )}

      {mainTab === "coaching" && (
        <section className="game-tab-panel" role="tabpanel">
          <div className="tab-heading">
            <h2>Hand coaching</h2>
            <p className="muted">Your most recent completed hand is open below. Older reviews are kept underneath.</p>
          </div>
          <QuizPanel reviews={session.reviews} bigBlind={hand.config.bigBlind} />
          {completed.length > 0 ? (
            <div className="coaching-history">
              {completed.map((h, index) => {
                const r = session.reviews[h.config.handNumber];
                const flagged = r?.decisions.filter((d) => d.verdict === "mistake" || d.verdict === "small-mistake").length ?? 0;
                const isLatest = index === 0;
                return (
                  <details className="coaching-hand" key={h.config.handNumber} open={isLatest}>
                    <summary>
                      <span className="coaching-hand-title">
                        <b>{isLatest ? "Latest hand" : `Hand #${h.config.handNumber}`}</b>
                        <small>#{h.config.handNumber} · {r ? `${r.decisions.length} decisions reviewed` : "Review pending"}</small>
                      </span>
                      <span className={flagged ? "flag" : "muted"}>{flagged ? `${flagged} to improve` : r ? "No major issues" : "Pending"}</span>
                    </summary>
                    <div className="coaching-hand-content">
                      {r ? (
                        <>
                          <p className="coach-summary">{summaryOf(r)}</p>
                          {simple ? (
                            <div className="coaching-cards">
                              {r.decisions.map((d) => <CoachCard key={d.logIndex} d={d} showStreet />)}
                            </div>
                          ) : null}
                        </>
                      ) : <p className="muted">The coach is preparing its review for this hand…</p>}
                      <div className="coaching-hand-actions">
                        <button className="small" onClick={() => setViewing(h.config.handNumber)}>Open full hand review →</button>
                        <HandExport hand={h} heroId={HERO_ID} review={r} title={t?.config.name} />
                      </div>
                    </div>
                  </details>
                );
              })}
            </div>
          ) : (
            <p className="muted">Your first hand review will appear here when a hand is complete.</p>
          )}
        </section>
      )}

      {mainTab === "stats" && (
        <section className="game-tab-panel" role="tabpanel">
          {t && <TournamentPanel t={t} />}
          <SessionLearningPanel reviews={session.reviews} />
          <StatsPanel stats={g.stats} seats={t ? seats.filter((x) => hand.players.some((p) => p.id === x.id)) : session.seats} heroId={HERO_ID} tableSize={session.settings.players} stylesShown={session.settings.showStyles || ended} help={helpSplit(session)} />
        </section>
      )}

      {mainTab === "history" && (
        <section className="game-tab-panel" role="tabpanel">
          {completed.length > 0 ? (
            <section className="log">
              <h2>Hand history</h2>
              {completed.map((h) => {
                const net = h.result!.net[HERO_ID];
                const me = h.players.find((p) => p.id === HERO_ID)!;
                const r = session.reviews[h.config.handNumber];
                const flagged = r?.decisions.filter((d) => d.verdict === "mistake" || d.verdict === "small-mistake").length ?? 0;
                return (
                  <details key={h.config.handNumber}>
                    <summary>
                      #{h.config.handNumber} · {me.position} · {me.holeCards.map(prettyCard).join(" ")} ·{" "}
                      <span className={net > 0 ? "win" : net < 0 ? "loss" : ""}>{net > 0 ? `+${net}` : net}</span>
                      {flagged > 0 && <span className="flag"> · ⚠ {flagged}</span>}
                    </summary>
                    <button className="small" onClick={() => setViewing(h.config.handNumber)}>Review this hand</button>
                    {r && <p className="coach-summary">{summaryOf(r)}</p>}
                  </details>
                );
              })}
            </section>
          ) : <p className="muted">Your completed hands will appear here.</p>}
          <section className="fair muted">
            <p>
              Deck commitment (SHA-256): <code>{session.commitment || "…"}</code>
            </p>
            {ended ? (
              <p>
                Seed: <code>{session.match.seed}</code>. Hash it to check it matches the commitment.
              </p>
            ) : (
              <div className="row">
                <button className="small ghost" onClick={() => setInSetup(true)}>
                  Table settings
                </button>
                <button className="small ghost" onClick={g.revealSeed}>
                  End session &amp; reveal seed
                </button>
              </div>
            )}
              </section>
          {session.match.hands.length > 0 && (
            <section className="panel">
              <h2>Export hands</h2>
              <p className="muted">All {session.match.hands.length} hands with the bots&apos; reasoning and the coach&apos;s notes. Export them for deeper analysis.</p>
              <div className="row">
                <button className="small" onClick={() => {
                  navigator.clipboard?.writeText(exportText(exportInput())).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  });
                }}>{copied ? "Copied ✓" : "Copy text"}</button>
                <button className="small" onClick={() => download(`mempoker-${stamp()}.txt`, exportText(exportInput()), "text/plain")}>Download .txt</button>
                <button className="small" onClick={() => download(`mempoker-${stamp()}.json`, exportJson(exportInput()), "application/json")}>Download .json</button>
              </div>
              {process.env.NEXT_PUBLIC_GITHUB_PAGES === "true" && (
                <p className="muted tiny">Shared history pages are disabled in this static preview. Copy or download your hand history instead.</p>
              )}
            </section>
          )}
        </section>
      )}




    </main>
  );
}
