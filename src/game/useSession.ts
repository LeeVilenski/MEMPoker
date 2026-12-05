"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HandAssist } from "@/ai/assist";
import { PROFILES } from "@/ai/profiles";
import { modelsFor, trackHands } from "@/ai/tracker";
import { bubbleFactorFor } from "@/tournament/field";
import { commitToSeed } from "@/engine/cards";
import { publicView } from "@/engine/game";
import type { PlayerAction } from "@/engine/types";
import { ai } from "@/lib/aiClient";
import {
  applyMove,
  createSession,
  HERO_ID,
  loadSession,
  nextHand as dealNext,
  startNextDay,
  resumeScheduledBreak,
  rebuyHero,
  saveSession,
  tournamentSeats,
  type Session,
  type Settings,
} from "./session";

const DELAY = { normal: 650, fast: 250, watching: 120 };

export function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [loaded, setLoaded] = useState(false);
  const reviewing = useRef(new Set<number>());

  // Load a saved session once on the client.
  useEffect(() => {
    setSession(loadSession());
    setLoaded(true);
  }, []);

  // Save (debounced).
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => saveSession(session), 300);
    return () => clearTimeout(t);
  }, [session, loaded]);

  const handsPlayed = session?.match.hands.length ?? 0;
  const tableSize = session?.settings.players ?? 2;
  const stats = useMemo(() => trackHands(session?.match.hands ?? []), [handsPlayed]); // eslint-disable-line react-hooks/exhaustive-deps
  const models = useMemo(() => modelsFor(session?.match.hands ?? [], tableSize), [handsPlayed, tableSize]); // eslint-disable-line react-hooks/exhaustive-deps

  // Bot turns.
  const hand = session?.hand ?? null;
  useEffect(() => {
    if (!session || !hand || hand.isComplete || hand.toAct === null) return;
    const actor = hand.players[hand.toAct];
    if (actor.isHuman) return;
    const seat =
      session.seats.find((x) => x.id === actor.id) ??
      (session.tournament ? tournamentSeats(session.tournament).find((x) => x.id === actor.id) : undefined) ??
      { id: actor.id, name: actor.name, isHuman: false };
    const hero = hand.players.find((p) => p.id === HERO_ID);
    const watching = !hero || hero.folded || hero.allIn;
    const delay = watching ? DELAY.watching : DELAY[session.settings.speed];
    let cancelled = false;
    const started = Date.now();
    const riskFactor = session.tournament
      ? bubbleFactorFor(session.tournament, actor.id, hand.players.filter((p) => p.id !== actor.id && !p.folded).map((p) => p.id))
      : 1;
    ai.decide({
      type: "decide",
      profile: PROFILES[seat.profile ?? "tag"].profile,
      seed: seat.seed ?? seat.id,
      view: publicView(hand, actor.id),
      models,
      riskFactor,
    })
      .then((d) => {
        const wait = Math.max(0, delay - (Date.now() - started));
        setTimeout(() => {
          if (cancelled) return;
          setSession((s) => (s && s.hand === hand ? applyMove(s, d.action, d.thought) : s));
        }, wait);
      })
      .catch((err) => console.error("Bot decision failed", err));
    return () => {
      cancelled = true;
    };
  }, [hand]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tournaments: the rest of the field finishes the round in the background worker.
  const roundPending = !!session?.roundPending;
  useEffect(() => {
    if (!session?.tournament || !roundPending || !hand?.isComplete) return;
    const t = session.tournament;
    let cancelled = false;
    ai.round({ type: "round", t, heroHand: hand })
      .then((next) => {
        if (cancelled) return;
        setSession((s) => (s && s.roundPending && s.hand === hand ? { ...s, tournament: next, roundPending: false } : s));
      })
      .catch((err) => console.error("Round failed", err));
    return () => {
      cancelled = true;
    };
  }, [roundPending, hand]); // eslint-disable-line react-hooks/exhaustive-deps

  // Coach review when a hand finishes.
  useEffect(() => {
    if (!hand?.isComplete) return;
    const n = hand.config.handNumber;
    if (session?.reviews[n] || reviewing.current.has(n)) return;
    reviewing.current.add(n);
    ai.review({ type: "review", hand, heroId: HERO_ID, models, riskFactor: session?.handRisk?.[n] ?? 1 })
      .then((r) => setSession((s) => (s ? { ...s, reviews: { ...s.reviews, [n]: r } } : s)))
      .catch((err) => console.error("Review failed", err))
      .finally(() => reviewing.current.delete(n));
  }, [hand]); // eslint-disable-line react-hooks/exhaustive-deps

  // The live hand helper: on your turn, ask the worker how your hand stands (your view only).
  const helper = session?.settings.helper ?? "off";
  const [assist, setAssist] = useState<HandAssist | null>(null);
  useEffect(() => {
    if (!session || !hand || hand.isComplete || hand.toAct === null || helper === "off") return;
    if (hand.players[hand.toAct].id !== HERO_ID) return;
    let cancelled = false;
    ai.assist({ type: "assist", view: publicView(hand, HERO_ID), models, mode: helper, riskFactor: session.handRisk?.[hand.config.handNumber] ?? 1 })
      .then((a) => !cancelled && setAssist(a))
      .catch((err) => console.error("Hand helper failed", err));
    return () => {
      cancelled = true;
    };
  }, [hand, helper]); // eslint-disable-line react-hooks/exhaustive-deps
  // Only show help for the decision in front of you.
  const liveAssist =
    assist && hand && !hand.isComplete && assist.handNumber === hand.config.handNumber && assist.logLength === hand.log.length && assist.mode === helper
      ? assist
      : null;

  const start = useCallback((settings: Settings) => {
    const s = createSession(settings);
    reviewing.current.clear();
    setSession(s);
    commitToSeed(s.match.seed).then((c) => setSession((x) => (x && x.match.seed === s.match.seed ? { ...x, commitment: c } : x)));
  }, []);

  const restore = useCallback((saved: Session) => {
    reviewing.current.clear();
    setSession(saved);
  }, []);

  const act = useCallback((a: PlayerAction) => {
    setSession((s) => {
      if (!s?.hand || s.hand.toAct === null || s.hand.players[s.hand.toAct].id !== HERO_ID) return s;
      try {
        const next = applyMove(s, a);
        // Note which hands you played with help, so your stats can tell them apart.
        const mode = s.settings.helper;
        if (mode === "off") return next;
        const n = s.hand.config.handNumber;
        const had = s.helped?.[n];
        return { ...next, helped: { ...s.helped, [n]: had === "suggest" ? "suggest" : mode } };
      } catch (err) {
        console.error(err);
        return s;
      }
    });
  }, []);

  const [simulating, setSimulating] = useState(false);
  const sessionRef = useRef(session);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  /** After you bust: play the rest of the tournament out, in chunks so the page stays responsive. */
  const watchRest = useCallback(() => {
    setSimulating(true);
    const step = () => {
      const s = sessionRef.current;
      if (!s?.tournament || s.tournament.finished) {
        setSimulating(false);
        return;
      }
      // Bigger chunks for bigger fields would freeze progress updates; ~15 rounds is smooth.
      ai.round({ type: "round", t: s.tournament, heroHand: null, rounds: 15 })
        .then((t) => {
          const cur = sessionRef.current;
          if (!cur?.tournament || cur.tournament.config.seed !== t.config.seed) return setSimulating(false);
          const next = { ...cur, tournament: t };
          sessionRef.current = next;
          setSession(next);
          setTimeout(step, 0);
        })
        .catch(() => setSimulating(false));
    };
    step();
  }, []);

  return {
    loaded,
    simulating,
    watchRest,
    session,
    stats,
    models,
    start,
    restore,
    act,
    nextHand: () => setSession((s) => (s ? dealNext(s) : s)),
    rebuy: () => setSession((s) => (s ? rebuyHero(s) : s)),
    nextDay: () => setSession((s) => (s ? startNextDay(s) : s)),
    resumeBreak: () => setSession((s) => (s ? resumeScheduledBreak(s) : s)),
    dismissTableNews: () => setSession((s) => (s ? { ...s, tableChanges: undefined } : s)),
    revealSeed: () => setSession((s) => (s ? { ...s, seedRevealed: true } : s)),
    setExplain: (explain: Settings["explain"]) => setSession((s) => (s ? { ...s, settings: { ...s.settings, explain } } : s)),
    assist: liveAssist,
    setHelper: (helper: Settings["helper"]) => setSession((s) => (s ? { ...s, settings: { ...s.settings, helper } } : s)),
    quit: () => setSession(null),
  };
}
