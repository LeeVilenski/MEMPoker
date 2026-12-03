"use client";

import { useEffect, useMemo, useState } from "react";
import { reviewHand, VERDICT_LABELS, type HandReview } from "@/ai/coach";
import { createRangeBot, SOLID_REG } from "@/ai/rangeBot";
import { download, exportJson, exportText } from "@/lib/export";
import { commitToSeed, prettyCard, randomSeed, type Card } from "@/engine/cards";
import { describeEntry } from "@/engine/describe";
import { applyAction, legalActions, potSize } from "@/engine/game";
import { publicView } from "@/engine/game";
import { createMatch, dealNextHand, recordHand, type MatchState } from "@/engine/match";
import type { HandState, PlayerAction } from "@/engine/types";

const HUMAN = "you";
const BOT = "bot";
const STARTING_STACK = 1000;
const SB = 5;
const BB = 10;
const BOT_DELAY_MS = 700;

/** Bot reasoning keyed by hand number, then log index of the action. */
type Reasons = Record<number, Record<number, string>>;

function CardView({ card, hidden }: { card?: Card; hidden?: boolean }) {
  if (hidden || !card) return <span className="card back" aria-label="face-down card" />;
  const red = card[1] === "h" || card[1] === "d";
  return <span className={`card ${red ? "red" : ""}`}>{prettyCard(card)}</span>;
}

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");

function HandLog({ h, reasons, review }: { h: HandState; reasons: Record<number, string>; review?: HandReview }) {
  const coachAt = new Map(review?.decisions.map((d) => [d.logIndex, d]) ?? []);
  return (
    <ol>
      {h.log.map((e, i) => {
        const c = coachAt.get(i);
        return (
          <li key={i} className={e.kind === "street" ? "street" : ""}>
            {describeEntry(e, h)}
            {c && (
              <div className={`coach ${c.verdict}`}>
                <span className="verdict">{VERDICT_LABELS[c.verdict]}</span>
                {c.verdict !== "good" && <span className="best"> · better: {c.best}</span>}
                <div>{c.note}</div>
              </div>
            )}
            {reasons[i] && <div className="why">🤖 {reasons[i]}</div>}
          </li>
        );
      })}
    </ol>
  );
}

function newMatch(): MatchState {
  return createMatch({
    seed: randomSeed(),
    smallBlind: SB,
    bigBlind: BB,
    players: [
      { id: HUMAN, name: "You", stack: STARTING_STACK, isHuman: true },
      { id: BOT, name: SOLID_REG.name, stack: STARTING_STACK },
    ],
  });
}

export default function PokerTable() {
  const [match, setMatch] = useState<MatchState | null>(null);
  const [hand, setHand] = useState<HandState | null>(null);
  const [commitment, setCommitment] = useState("");
  const [reasons, setReasons] = useState<Reasons>({});
  const [betTo, setBetTo] = useState(0);
  const [error, setError] = useState("");
  const [revealSeed, setRevealSeed] = useState(false);
  const [bot, setBot] = useState(() => createRangeBot(SOLID_REG, "init"));
  const [reviews, setReviews] = useState<Record<number, HandReview>>({});
  const [copied, setCopied] = useState(false);

  // Start a match on the client (random seed must not run during SSR).
  const start = () => {
    const m = newMatch();
    const dealt = dealNextHand(m);
    setMatch(dealt.match);
    setHand(dealt.hand);
    setReasons({});
    setReviews({});
    // The bot's own mixing seed is separate from the deck seed and never sees it.
    setBot(createRangeBot(SOLID_REG, randomSeed()));
    setRevealSeed(false);
    setCommitment("");
    commitToSeed(m.seed).then(setCommitment);
  };
  useEffect(start, []);

  const legal = hand ? legalActions(hand) : null;
  const actor = hand && hand.toAct !== null ? hand.players[hand.toAct] : null;
  const myTurn = actor?.id === HUMAN;

  // Reset the bet slider whenever it becomes your turn.
  useEffect(() => {
    if (myTurn && legal) setBetTo(legal.minTo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myTurn, hand?.log.length]);

  // Bot turn.
  useEffect(() => {
    if (!hand || hand.isComplete || !actor || actor.id !== BOT) return;
    const t = setTimeout(() => {
      const decision = bot.decide(publicView(hand, BOT));
      const logIndex = hand.log.length;
      setReasons((r) => ({ ...r, [hand.config.handNumber]: { ...r[hand.config.handNumber], [logIndex]: decision.reasoning } }));
      setHand(applyAction(hand, decision.action));
    }, BOT_DELAY_MS);
    return () => clearTimeout(t);
  }, [hand, actor, bot]);

  // Coach review once a hand is over (deferred so the result renders first).
  useEffect(() => {
    if (!hand?.isComplete || reviews[hand.config.handNumber]) return;
    const t = setTimeout(() => {
      setReviews((r) => ({ ...r, [hand.config.handNumber]: reviewHand(hand, HUMAN) }));
    }, 30);
    return () => clearTimeout(t);
  }, [hand, reviews]);

  // Record finished hands into the match exactly once.
  useEffect(() => {
    if (hand?.isComplete && match && match.hands.length < match.handNumber) setMatch(recordHand(match, hand));
  }, [hand, match]);

  const act = (a: PlayerAction) => {
    if (!hand) return;
    try {
      setError("");
      setHand(applyAction(hand, a));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const next = () => {
    if (!match || match.isOver) return;
    const dealt = dealNextHand(match);
    setMatch(dealt.match);
    setHand(dealt.hand);
  };

  const pot = hand ? potSize(hand) : 0;
  const presets = useMemo(() => {
    if (!hand || !legal || !(legal.canBet || legal.canRaise)) return [];
    const toCall = legal.callAmount;
    const sized = (f: number) => {
      const to = hand.currentBet + Math.round(((pot + toCall) * f) / SB) * SB;
      return Math.min(legal.maxTo, Math.max(legal.minTo, to));
    };
    return [
      { label: "⅓", to: sized(1 / 3) },
      { label: "½", to: sized(0.5) },
      { label: "¾", to: sized(0.75) },
      { label: "Pot", to: sized(1) },
      { label: "All-in", to: legal.maxTo },
    ];
  }, [hand, legal, pot]);

  if (!hand || !match) return <main className="wrap">Shuffling…</main>;

  const you = hand.players.find((p) => p.id === HUMAN)!;
  const botSeat = hand.players.find((p) => p.id === BOT)!;
  const botShown = hand.log.some((e) => e.kind === "showdown" && e.playerId === BOT);
  const handReasons = reasons[hand.config.handNumber] ?? {};
  const completed = [...match.hands].reverse();
  const winner = match.isOver ? match.seats.find((s) => s.stack > 0) : null;

  const exportInput = () => ({ match, heroId: HUMAN, botReasons: reasons, reviews, seedRevealed: revealSeed });

  const Seat = ({ p, showCards }: { p: typeof you; showCards: boolean }) => (
    <div className={`seat ${actor?.id === p.id ? "acting" : ""} ${p.folded ? "folded" : ""}`}>
      <div className="seat-head">
        <span className="name">{p.name}</span>
        <span className="badge">{p.position}</span>
      </div>
      <div className="cards">
        {p.holeCards.map((c, i) => (
          <CardView key={i} card={c} hidden={!showCards} />
        ))}
      </div>
      <div className="stack">
        {p.stack}
        {p.allIn && <span className="allin"> ALL-IN</span>}
      </div>
      {p.committedStreet > 0 && !hand.isComplete && <div className="chips">{p.committedStreet}</div>}
    </div>
  );

  return (
    <main className="wrap">
      <header className="top">
        <h1>MEMPoker</h1>
        <span className="muted">
          Hand {hand.config.handNumber} · Blinds {SB}/{BB}
        </span>
      </header>

      <section className="felt">
        <Seat p={botSeat} showCards={botShown} />
        <div className="middle">
          <div className="board">
            {[0, 1, 2, 3, 4].map((i) =>
              hand.board[i] ? <CardView key={i} card={hand.board[i]} /> : <span key={i} className="card slot" />,
            )}
          </div>
          <div className="pot">Pot {pot}</div>
        </div>
        <Seat p={you} showCards />
      </section>

      <section className="controls">
        {revealSeed && !match.isOver ? (
          <div className="result">
            <p className="big">Match ended</p>
            <button onClick={start}>New match</button>
          </div>
        ) : hand.isComplete ? (
          <div className="result">
            <p>
              {hand.result!.net[HUMAN] > 0
                ? `You won ${hand.result!.net[HUMAN]}`
                : hand.result!.net[HUMAN] < 0
                  ? `You lost ${-hand.result!.net[HUMAN]}`
                  : "Split pot"}
            </p>
            {reviews[hand.config.handNumber] ? (
              <p className="coach-summary">🎓 {reviews[hand.config.handNumber].summary}</p>
            ) : (
              <p className="muted">Coach is reviewing…</p>
            )}
            {winner ? (
              <>
                <p className="big">{winner.id === HUMAN ? "You win the match!" : `${winner.name} wins the match.`}</p>
                <button onClick={start}>New match</button>
              </>
            ) : (
              <button onClick={next}>Next hand</button>
            )}
          </div>
        ) : myTurn && legal ? (
          <>
            <div className="row">
              {legal.canFold && (
                <button className="fold" onClick={() => act({ type: "fold" })}>
                  Fold
                </button>
              )}
              {legal.canCheck && <button onClick={() => act({ type: "check" })}>Check</button>}
              {legal.canCall && <button onClick={() => act({ type: "call" })}>Call {legal.callAmount}</button>}
              {(legal.canBet || legal.canRaise) && (
                <button className="raise" onClick={() => act({ type: legal.canBet ? "bet" : "raise", to: betTo })}>
                  {legal.canBet ? "Bet" : "Raise to"} {betTo}
                </button>
              )}
            </div>
            {(legal.canBet || legal.canRaise) && (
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
                  step={SB}
                  value={betTo}
                  onChange={(e) => setBetTo(Number(e.target.value))}
                  aria-label="Bet size"
                />
              </>
            )}
            {legal.canCall && (
              <p className="muted hint">
                Pot odds: you need {Math.round((legal.callAmount / (pot + legal.callAmount)) * 100)}% equity to call.
              </p>
            )}
            {error && <p className="error">{error}</p>}
          </>
        ) : (
          <p className="muted">{actor ? `${actor.name} is thinking…` : ""}</p>
        )}
      </section>

      <section className="log">
        <h2>This hand</h2>
        <HandLog h={hand} reasons={hand.isComplete ? handReasons : {}} review={hand.isComplete ? reviews[hand.config.handNumber] : undefined} />
      </section>

      {completed.length > 0 && (
        <section className="log">
          <h2>Hand history</h2>
          {completed.map((h) => {
            const net = h.result!.net[HUMAN];
            const r = reasons[h.config.handNumber] ?? {};
            const me = h.players.find((p) => p.id === HUMAN)!;
            return (
              <details key={h.config.handNumber}>
                <summary>
                  #{h.config.handNumber} · {me.position} · {me.holeCards.map(prettyCard).join(" ")} ·{" "}
                  <span className={net > 0 ? "win" : net < 0 ? "loss" : ""}>{net > 0 ? `+${net}` : net}</span>
                </summary>
                {reviews[h.config.handNumber] && <p className="coach-summary">🎓 {reviews[h.config.handNumber].summary}</p>}
                <HandLog h={h} reasons={r} review={reviews[h.config.handNumber]} />
              </details>
            );
          })}
        </section>
      )}

      {match.hands.length > 0 && (
        <section className="export">
          <h2>Export hands</h2>
          <p className="muted">All {match.hands.length} hands with the bot&apos;s reasoning and the coach&apos;s notes. Paste or attach the text version in a chat with Claude for deeper analysis.</p>
          <div className="row">
            <button className="small" onClick={() => {
              const text = exportText(exportInput());
              navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
            }}>{copied ? "Copied ✓" : "Copy text"}</button>
            <button className="small" onClick={() => download(`mempoker-${stamp()}.txt`, exportText(exportInput()), "text/plain")}>Download .txt</button>
            <button className="small" onClick={() => download(`mempoker-${stamp()}.json`, exportJson(exportInput()), "application/json")}>Download .json</button>
          </div>
        </section>
      )}

      <section className="fair muted">
        <p>
          Deck commitment (SHA-256): <code>{commitment || "…"}</code>
        </p>
        {match.isOver || revealSeed ? (
          <p>
            Seed: <code>{match.seed}</code>. Hash it to check it matches the commitment shown before the match.
          </p>
        ) : (
          <button className="small ghost" onClick={() => setRevealSeed(true)}>
            End match &amp; reveal seed
          </button>
        )}
      </section>
    </main>
  );
}
