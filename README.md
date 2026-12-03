# MEMPoker

A browser poker trainer with a range-based, bluffable AI and hand-by-hand review.

See [PLAN.md](PLAN.md) for the full project plan.

## Status

- [x] **Phase 1: Engine.** No-Limit Hold'em for 2–9 players, hand evaluator, side pots, hand history
- [x] **Phase 2: Range-based AI.** Reads your range from your actions, EV-based decisions with fold equity, seeded mixing, explanations
- [x] **Phase 3: Review.** Coach verdicts on every decision you make, a step-through replay of each hand with range/equity/EV charts, and session export (text for AI analysis, or JSON)
- [x] **Phase 4: Personalities and learning.** Five bot styles; a tracker that learns every player's tendencies from public information and feeds them back into how the bots (and the coach) read them
- [x] **Phase 5: Full ring.** Choose 2–9 players; mobile oval table with HUD stats, last-action labels and dealer button

## Running it

```bash
npm install
npm run dev      # http://localhost:3000
npm test         # engine + bot tests
```

## Layout

| Path | What it does |
|---|---|
| `src/engine/cards.ts` | Cards, seeded shuffle, SHA-256 seed commitment |
| `src/engine/evaluator.ts` | 5–7 card hand evaluator (fuzz-tested against a brute-force reference) |
| `src/engine/game.ts` | Hand engine: blinds, betting rules, min-raises, short all-ins, side pots, showdown, `publicView` |
| `src/engine/match.ts` | Match flow: button rotation, stacks carried over, bust-outs |
| `src/engine/describe.ts` | Plain-English hand log |
| `src/engine/fastEval.ts` | Integer hand scorer used for equity (matches `evaluate()` exactly) |
| `src/ai/combos.ts`, `preflopTable.ts` | The 1,326 starting combos and a generated 169-class preflop ranking (`npx tsx scripts/gen-preflop.ts`) |
| `src/ai/strength.ts` | Per-combo hand strength and buckets on any board, including draws |
| `src/ai/likelihood.ts` | P(action \| hand): opening ranges, defence vs bet size, value/bluff ratios |
| `src/ai/reader.ts` | Rebuilds each opponent's range from the public log |
| `src/ai/equity.ts` | Monte Carlo equity vs weighted ranges (multiway) |
| `src/ai/rangeBot.ts` | The bot: equity, fold equity, EV per option, seeded mixing, reasoning |
| `src/ai/coach.ts` | Reviews your decisions from your seat after each hand |
| `src/lib/export.ts` | Session export (readable text for AI analysis, and JSON) |
| `src/ai/profiles.ts` | Bot personalities and how to beat each one |
| `src/ai/tracker.ts` | Learns VPIP/PFR/aggression/fold-to-bet/showdown bluffs → opponent models |
| `src/ai/worker.ts`, `service.ts`, `src/lib/aiClient.ts` | Runs the AI in a Web Worker (main-thread fallback) |
| `src/game/session.ts`, `useSession.ts` | Session state, bot turn loop, rebuys, localStorage save/resume |
| `src/components/` | Setup, Table, Controls, HandLog, ReviewViewer, StatsPanel, Game |

## Fair-play guarantees

- Bots only ever receive `publicView()`: no opponent hole cards, no deck, no match seed. This is covered by a test.
- Each match's deck comes from a random seed. Its SHA-256 hash is shown at the start and the seed is revealed at the end, so you can check the deal wasn't changed.
- Bot reasoning is logged with every action but only shown once the hand is over.
- The coach judges decisions, not results: it uses only what you could see at the time.
- Exports never include the deck seed until the match is over (it would reveal future hands).

## How the AI thinks

1. **Reads your range.** You start with all 1,326 hands. Every action you take reweights them by how likely that action is with each hand (e.g. a big river bet keeps your strong hands plus a share of bluffs).
2. **Works out equity** against that range by simulation.
3. **Values each option.** Calls use pot odds. Bets use predicted fold equity (from the same model it reads you with) plus equity when called.
4. **Mixes.** It picks between near-equal options at random (seeded), so it isn't predictable, but it doesn't make big mistakes on purpose.

By default it assumes you bluff a little less than a perfectly balanced player, so well-sized bluffs can work. As you play, the tracker updates that: get caught bluffing the river and your big bets lose credibility; fold to bets a lot and you'll get bluffed more. The "How the table reads you" panel shows what it has learned.

## Bot styles

| Style | Plays like | How to beat them |
|---|---|---|
| Solid Reg | Tight-aggressive, standard ranges | Hard to exploit; don't over-bluff |
| Rock | Very tight, rarely bluffs | Steal blinds; believe their big bets |
| LAG | Loose-aggressive pressure | Call down lighter; 3-bet strong hands |
| Calling Station | Limps and calls too much | Never bluff; value-bet bigger |
| Maniac | Bets and raises constantly | Trap: check-call good hands |

Styles can be hidden at setup, so you can practise working them out from the HUD and their play, then reveal them.
