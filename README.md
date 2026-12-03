# MEMPoker

A browser poker trainer with a range-based, bluffable AI and hand-by-hand review.

See [PLAN.md](PLAN.md) for the full project plan.

## Status

- [x] **Phase 1: Engine.** Heads-up and multi-way No-Limit Hold'em, hand evaluator, side pots, hand history, playable table vs a placeholder bot
- [ ] Phase 2: Range-based AI
- [ ] Phase 3: Review screen
- [ ] Phase 4: Player modelling and personalities
- [ ] Phase 5: 6-max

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
| `src/ai/` | Bot interface and the phase-1 placeholder bot |
| `src/components/PokerTable.tsx` | Playable table UI |

## Fair-play guarantees

- Bots only ever receive `publicView()`: no opponent hole cards, no deck, no match seed. This is covered by a test.
- Each match's deck comes from a random seed. Its SHA-256 hash is shown at the start and the seed is revealed at the end, so you can check the deal wasn't changed.
- Bot reasoning is logged with every action but only shown once the hand is over.
