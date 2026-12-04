# MEMPoker

A browser poker trainer with a range-based, bluffable AI and hand-by-hand review.

See [PLAN.md](PLAN.md) for the full project plan.

## Status

- [x] **Phase 1: Engine.** No-Limit Hold'em for 2–9 players, hand evaluator, side pots, hand history
- [x] **Phase 2: Range-based AI.** Reads your range from your actions, EV-based decisions with fold equity, seeded mixing, explanations
- [x] **Phase 3: Review.** Coach verdicts on every decision you make, a step-through replay of each hand with range/equity/EV charts, and session export (text for AI analysis, or JSON)
- [x] **Phase 4: Personalities and learning.** Five bot styles; a tracker that learns every player's tendencies from public information and feeds them back into how the bots (and the coach) read them
- [x] **Phase 5: Full ring.** Choose 2–9 players; mobile oval table with HUD stats, last-action labels and dealer button
- [x] **Beginner coach.** Every decision after the flop shows how your hand stacks up against the hands each opponent would play that way (with real example hands), bet sizes as a share of the pot, the price to call, and why the best play is best (value bet, bluff, semi-bluff, continuation bet…). See [docs/COACH_REDESIGN.md](docs/COACH_REDESIGN.md)
- [x] **Live hand helper.** On your turn: hand strength and the price, or hand strength plus the coach's suggested play. Toggle it any time (Off / Strength / + Suggestion); it uses only what you can see. Your stats compare mistakes with and without help
- [x] **Learning layer.** Each decision is tagged with the idea it teaches (value bets, bluffs, c-bets, the price of a call…) with a short lesson; the session panel shows which ideas you keep missing; poker words in the coach's text are tappable for their meaning; and "Test yourself" quizzes you on your own past spots
- [x] **Tournament mode.** Rising blinds with big-blind antes, no rebuys, payouts and ICM. Fields from 2 to 2,000: you play your table, the rest of the field is simulated hand by hand (tables break, players move, the bubble bursts)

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
| `src/ai/handVsRange.ts` | Your hand vs an opponent's likely hands: beats you / you beat, example hands, what beats you in plain words, the cards that help you |
| `src/ai/betPurpose.ts` | Why a play: value bet, bluff, semi-bluff, c-bet, protection, trap, pot control, price |
| `src/ai/assist.ts` | The live hand helper (your public view only) |
| `src/ai/lessons.ts`, `glossary.ts`, `quiz.ts` | Lessons per idea, the glossary of poker words, and practice questions from your hands |
| `src/lib/export.ts` | Session export (readable text for AI analysis, and JSON) |
| `src/ai/profiles.ts` | Bot personalities and how to beat each one |
| `src/ai/tracker.ts` | Learns VPIP/PFR/aggression/fold-to-bet/showdown bluffs → opponent models |
| `src/ai/worker.ts`, `service.ts`, `src/lib/aiClient.ts` | Runs the AI in a Web Worker (main-thread fallback) |
| `src/game/session.ts`, `useSession.ts` | Session state, bot turn loop, rebuys, localStorage save/resume |
| `src/components/` | Setup, Table, Controls, HandLog, ReviewViewer, StatsPanel, Game |

## Explanations

The coach and the bots explain every decision in **plain English** by default ("you'd win about 1 time in 4, and you needed 1 time in 3, so folding was better"), with friendly seat names (Dealer, Big blind, Early, Middle, Late). Switch to **Detailed** for equity, pot odds, ranges and EV, or tap "Show the maths" in the step-through review.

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

**The coach goes a bit further** than the bots when it judges your play:

- **How you look.** When it predicts how others react to your bet, it counts the story your line tells. A raise from an early seat represents a strong range, so a c-bet gets more folds; limping and calling looks weak, so value bets get called more. The card shows this as "How you look".
- **Weak hands don't win their full equity.** Checking ace-high with a gutshot isn't a free look at the turn: you'll often fold to a bet. Strong hands win more than their equity, because they get paid later.
- **Traps as plans.** Check-calling a strong hand keeps in the bluffs a raise would fold, and some of them bet again. That is valued, and judged against check-raising (which it favours on boards with lots of draws).
- **Suited aces** count as opens just outside a seat's raw range: the ace blocks AA/AK and the suit makes nut flushes. Borderline opens say plainly that raising and folding are about equal.

By default it assumes you bluff a little less than a perfectly balanced player, so well-sized bluffs can work. As you play, the tracker updates that: get caught bluffing the river and your big bets lose credibility; fold to bets a lot and you'll get bluffed more. The "How the table reads you" panel shows what it has learned.

## Tournaments

- **Structure:** WSOP-style levels from 100/200 with a 200 big-blind ante; Turbo (6 hands a level), Standard (10) or Deep (20).
- **Field:** 2–10,000 players, 6- or 9-max tables. Your table is played with the full AI; every other table plays one hand with fast chart-based bots each time you do. Eliminations get finishing places; tables are broken and balanced like a tournament director would.
- **Payouts:** about 15% of the field paid (sit-and-go splits for small fields), steep at the top, min-cash ~1.5–2× buy-in.
- **Tournament thinking:** under ~12 BB the bots (and the coach) play push/fold with near-Nash widths. Near the bubble and at the final table, a bubble factor (exact ICM when 12 or fewer are left, approximated before) makes calls risking your stack need more equity, and the coach explains the difference from plain pot odds.
- **Status bar:** level and blinds, players left, average stack, your stack in BB, your chip rank, Harrington M with zone advice, and a bubble alert.
- **Your table changes:** a banner says who busted (and in what place), who was moved to balance the tables and who sat down; new players get a "New" tag and busted players an "Out · 176th" tag on their seat.
- **Multi-day events:** the real-event presets play over days of about ten hours (five two-hour levels in the Main Event). At the end of a day play stops: you bag your chips, see your rank, the average and how many went out, then start the next day at a freshly drawn table.
- After you bust, "Watch the rest" simulates the tournament to the end and shows the final results.
- **Hand-for-hand** starts when the field is within one bust per table of the money. Players who bust on the same hand at different tables tie and split the prize for those places, as at the WSOP Main Event bubble.

### Real events

One-tap presets for recent WSOP events with their real field size, buy-in and currency, table size, starting stack, paid places and relative level length: the 2026 Main Event (9,208 players, 1,383 paid, $15,000 min-cash), the 2025 WSOP Europe Main, Mini Main and Colossus, and the $25k, $25k 6-max, $50k, $100k and $250k High Rollers (`src/tournament/presets.ts`). Live levels are 60–120 minutes, so level lengths are scaled (2-hour levels → 24 hands) to keep each event's pace relative to the others. Prize pools don't deduct the house fee.

The rest of the field is simulated in the Web Worker, so even a 9,208-player field only adds a fraction of a second between your hands.

### How realistic is the field?

`src/tournament/realism.ts` measures simulated tournaments, and `realism.test.ts` fails if they drift from real-world benchmarks (`npx tsx scripts/realism.ts` prints the numbers):

| | Turbo | Standard | Deep |
|---|---|---|---|
| Average stack when the bubble bursts | ~15 BB | ~21 BB | ~32 BB |
| Field busted in the first two levels | ~2% | ~4% | ~4% |

- The elimination rate drops by roughly a quarter to a half on the bubble (medium stacks tighten up; the background bots use the same bubble-factor model as your table) and jumps once it bursts, as short stacks who were waiting finally shove.
- Big stacks open wider near the money; deep stacks don't get it all in with one pair.
- Limitation: levels are much shorter than live events (6–20 hands instead of ~60), so stacks at the bubble are shallower than the ~50 BB typical of the WSOP Main Event.

| Path | What it does |
|---|---|
| `src/tournament/structure.ts` | Blind levels, payouts, ICM, bubble factor, M-ratio and zones |
| `src/tournament/field.ts` | Seating, round simulation, eliminations, table breaking/balancing, levels |
| `src/tournament/simBot.ts` | Fast bot for the simulated tables |

## Bot styles

| Style | Plays like | How to beat them |
|---|---|---|
| Solid Reg | Tight-aggressive, standard ranges | Hard to exploit; don't over-bluff |
| Rock | Very tight, rarely bluffs | Steal blinds; believe their big bets |
| LAG | Loose-aggressive pressure | Call down lighter; 3-bet strong hands |
| Calling Station | Limps and calls too much | Never bluff; value-bet bigger |
| Maniac | Bets and raises constantly | Trap: check-call good hands |

Styles can be hidden at setup, so you can practise working them out from the HUD and their play, then reveal them.
