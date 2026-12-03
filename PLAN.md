# MEMPoker — Project Plan

A browser poker trainer for improving your play. The AI opponents play fair (they never see your cards), can be bluffed, and explain every decision afterwards in a hand-by-hand review.

## Feasibility

Very feasible. The poker engine is the easy part. The real work is the AI, and the design below makes it play fair, makes it bluffable, and lets it explain itself, all from the same mechanism.

## Core idea: the AI reasons about your *range*, not your cards

The AI never sees your hole cards. Instead it keeps a weighted list of all 1,326 starting hands you *could* hold and updates it after every action you take:

- You open from the button → it keeps a wide range of hands
- You 3-bet from early position → it narrows your range to strong hands
- You overbet a river where the flush just came in → it gives flushes and bluffs more weight

At each decision it calculates its equity against that range, then compares the pot odds, the fold equity it expects from you, and the expected value (EV) of folding, calling or raising at a few bet sizes.

**That's what makes it bluffable.** If your line and your sizing tell a convincing story, its read of your range shifts towards strong hands and it folds hands that beat you. It isn't scripted.

## Why it won't feel cheap

- **Hard separation:** the AI module only gets the public game state. Your cards are never passed to it, so cheating isn't possible in the code.
- **Provably fair deck:** each match uses a seeded shuffle, and the seed is revealed afterwards so you can check the deal.
- **Mixed strategies with a fixed seed:** a fully predictable AI is easy to exploit and feels robotic. Real strategy mixes actions (e.g. bluffing a given spot 30% of the time). Using a seed means any hand can still be replayed exactly.
- **It learns your tendencies:** it tracks your stats (VPIP, PFR, aggression, fold to c-bet, showdowns). Get caught bluffing twice and it starts calling lighter. That's earned, not rigged.
- **No rubber-banding:** it never plays better when you're winning or worse when you're losing.

## Personalities

Every bot runs on the same engine with different settings:

| Personality | Style |
|---|---|
| TAG | Tight-aggressive |
| LAG | Loose-aggressive |
| Calling station | Calls too much, rarely folds |
| Nit | Very tight, only plays premiums |
| Solid reg | Near-balanced, closest to GTO |

Concepts covered: position-based opening ranges, c-betting, check-raises, polarised bet sizing, blockers, minimum defence frequency (MDF), stack-to-pot ratio (SPR).

## Hand review

Step through each hand action by action and see:

- Your position, the pot, pot odds and SPR
- **The AI's view:** "I had you on 40% flushes and 25% bluffs. I needed 30% equity, had 24%, so I folded."
- **Feedback on your play:** "You called needing 33% equity but had about 18% against its likely range."
- A leak report across sessions (e.g. you over-fold the big blind)

Optional extra: an LLM turns the calculated numbers into plain-English coaching. It only explains the decisions, never makes them.

## Build plan

1. **Engine** — heads-up No-Limit Hold'em, hand evaluator, side pots, hand history logging
2. **Range AI** — equity calculations in a Web Worker, EV-based decisions, reasoning stored for every action
3. **Review screen** — step-through replay with the AI's view and pot maths
4. **Player modelling and personalities**
5. **6-max** — the seats around the table give you the full positional lessons, with each bot modelling you separately

Phases 1–3 alone would already be a useful trainer.

## Tech stack

- TypeScript + Next.js, hosted on Vercel
- Poker engine and AI as pure TypeScript modules (no UI dependencies), so they're testable
- Equity calculations (Monte Carlo) in a Web Worker to keep the UI responsive
- Hand histories in localStorage first, Neon (Postgres) later
