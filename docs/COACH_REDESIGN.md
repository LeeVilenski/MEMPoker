# Coach redesign: plain, concrete, beginner-first

## The problem

Today the coach (`src/ai/coach.ts`, `src/ai/plainCoach.ts`, `src/components/CoachCard.tsx`):

- **Only speaks after the hand.** While you play, nothing tells you how good your hand is.
- **Describes opponents by mood rather than by hands.** It says "A big bet like that usually means they think they're ahead". A beginner can't picture that. They need "hands like A♠K♦ or 9♣9♦".
- **Describes bets loosely.** It says "bet big" or "made a small bet". The exact size relative to the pot only shows up in the maths row, and the price it creates isn't spelled out.
- **Never answers "how good is my hand, really?"** It gives one win chance ("you'd win about 1 time in 3"). It never shows *which* of their hands beat you and which you beat. That is the main thing a newer player can't work out alone.
- **Says why only once something went wrong.** Value bets, bluffs and c-bets are mentioned in tips, but no decision is labelled with its *purpose*.

The engine already has everything needed to fix this. Each opponent's weighted range comes from `reader.ts`, per-combo strength and buckets from `strength.ts`, example hands from `rangeStory.ts`, and the pot and price from `Thought.context`. The work is mostly new *analysis shapes* plus new wording, not new AI.

---

## Guiding rules for every coach sentence

1. **Hands rather than moods.** Whenever a player is mentioned, name 2–3 example hands they'd play this way, with real suits that fit the board. Write "flush draws like K♥Q♥", never just "draws".
2. **Bets as a share of the pot, always.** Write "Late bet 300 into 400, three-quarters of the pot", never just "bet 300" or "bet big".
3. **Turn every size into a price.** Write "Calling 300 to win 700 means you need to win 3 times in 10". Use "X times in Y" or "1 in N", never bare percentages, in plain mode.
4. **Every action gets a purpose.** It is one of value bet, bluff, semi-bluff, continuation bet, protection, pot control, trap, good-price call, or fold. The coach says which one and why, in one sentence.
5. **One idea per line, numbers last.** Lead with the idea ("Worse hands will call"), then the evidence ("A♠Q♦ and K♥J♥ call, and you beat both").
6. **Teach rather than score.** A "Good" verdict still explains why, because that's how the pattern sticks.

---

## 1. The foundation: "How good is my hand?" (start here)

### New analysis: `src/ai/handVsRange.ts`

For your two cards, the board, and one opponent's weighted range, sort every combo they could hold into groups:

| Group | Meaning |
|---|---|
| **Beats you now** | Their made hand is better than yours right now |
| **You beat now** | Your made hand is better |
| **Ties** | Same hand (e.g. they also hold AJ) |
| **Behind but drawing** | You're ahead, but their draw can pass you (flush or straight draws, overcards) |
| **You're drawing** | You're behind, but you have outs |

For each group, return:
- its **share of their range**, by weight
- **3 example combos**, the heaviest-weighted ones, with suits. Examples skip any combo that uses your cards or the board. Draw examples keep the board's suit, so a heart-draw example shows hearts.
- for draws: **outs**, and the chance to hit on the next card and by the river (rule of 2 and 4, or exact counts)

The comparison uses the existing `fastEval` `score()` on the current board, so no Monte Carlo is needed. It's fast enough to run live. Overall win chance still comes from `equity.ts`.

**More than one opponent:** run the analysis for each player who's still in, then combine:
"Each of them has you beat only about 1 time in 5, but with three of them, *someone* does about half the time" (1 − 0.8³ ≈ 0.49). This is the single most useful lesson for multiway pots, and the current coach only hints at it ("at least one of them often has something decent").

### The "hand ladder" (replaced: see "Readability rework" below)

A short ladder for this board, from the best possible hand down to nothing, with **you are here** marked and their likely hands shaded:

```
Board: J♥ 8♥ 3♣            Late's likely hands (they bet ¾ pot)
───────────────────────────────────────────────────────────────
Flush draw → flush         (none yet; K♥Q♥, Q♥T♥ are drawing to it)
Set                        8♦8♠, 3♠3♦                 ███ 12%
Two pair                   J♠8♠                        █   4%
Top pair, best kicker  ◀ YOU  A♠J♦  (ties: A♣J♣)       █   3%
Top pair, worse kicker     K♣J♣, Q♠J♠                 ████ 22%
Pair below top             T♠T♦, 9♣9♦, A♥8♣           ███ 15%
Draws                      K♥Q♥, Q♥T♥, T♠9♠           ██████ 30%
Nothing                    A♦K♦, A♣Q♣                  ██  14%
───────────────────────────────────────────────────────────────
You beat about 7 in 10 of these. About 3 in 10 are draws that
can still catch up: hearts give them a flush.
Overall you win about 2 times in 3.
```

(The percentages are illustrative. The real numbers come from the reader's weights.)

### Where it appears

- **After the hand (Phase B):** a new first row on the coach card for every decision after the flop.
- **During the hand (Phase C, optional):** a "Hand helper" panel on your turn.

---

## 2. Talking about other players: example hands

Replace the mood-based `tableLine()` in `plainCoach.ts` with a hands-based version. It reuses `rangeStory.ts`'s `postflopSummary` and `preflopSummary`, which already pick examples, but with real suits.

**Before:**
> Late bet big on the flop. A big bet like that usually means they think they're ahead.

**After:**
> Late bet 300 into 400 (three-quarters of the pot) on the flop. Players who bet this much here usually have **a good Jack (K♣J♣, Q♠J♠)** or **a flush draw (K♥Q♥)**, and sometimes **a set (8♦8♠)**. You beat everything except the set.

Before the flop:
> Early raised first. From an early seat, most players only do that with about the top 15% of hands: **pairs from 7-7 up, A-Q, A-J suited, K-Q suited**. Your K-J offsuit is behind most of those.

Their profile, when the tracker has learned one (`profiles.ts`, `tracker.ts`), is added to the sentence in the same concrete way:
> This player calls a lot, so their range is wider: **weak Jacks (J♠7♠) and any Eight** too.

---

## 3. Talking about bets: always as a share of the pot

### Bet sizes everywhere

- The **coach** gives every bet as amount, then pot, then share of the pot. `potShare()` already exists in `plainCoach.ts`. Use it everywhere, not just in sizing advice.
- The **hand log** (`describe.ts` / `HandLog.tsx`): "Late bets 300 (¾ pot)".
- The **bet controls**: label the preset buttons **⅓ pot · ½ pot · ¾ pot · Pot · All-in** with the chip amount underneath, so you learn the sizes by using them.

### The price card

One reusable sentence for "facing a bet":
> They bet **half the pot**. You call 200 to win 600, so **you need to win 1 time in 4**. You win about 1 time in 3, so calling makes money.

And a cheat sheet in the glossary and the "Show the maths" area. All of these are standard pot-odds numbers:

| Their bet | You need to win (to call) | A bluff of this size must work |
|---|---|---|
| ¼ pot | 1 in 6 | 1 in 5 |
| ⅓ pot | 1 in 5 | 1 in 4 |
| ½ pot | 1 in 4 | 1 in 3 |
| ⅔ pot | about 2 in 7 | 2 in 5 |
| ¾ pot | 3 in 10 | 3 in 7 |
| Pot | 1 in 3 | 1 in 2 |
| 2× pot | 2 in 5 | 2 in 3 |

### What sizes usually mean

A short, honest guide that the coach can quote:
- **Small (¼–⅓):** cheap, often bet with many hands. It's asking a question.
- **Medium (½–¾):** the normal bet for good hands and good draws.
- **Big (pot or more):** usually very strong *or* a bluff, and rarely in between. Ask which one their story supports.

---

## 4. Why a choice is best: label every decision's purpose

### New: `src/ai/betPurpose.ts`

This classifies each option the coach compares, both yours and the best one, from data `OptionEval` and `Thought` already hold (`equityWhenCalled`, `foldEquity`, `image`, who raised before the flop, outs):

| Purpose | Rule (roughly) | Core sentence |
|---|---|---|
| **Value bet** | Ahead of the hands that call | "Bet because **worse hands will call**." |
| **Bluff** | Behind when called, no real outs, folds pay for it | "Bet because **better hands will fold**." |
| **Semi-bluff** | Behind now, but with a strong draw | "Bet because **you win two ways**: they fold now, or you hit." |
| **Continuation bet** | You raised before the flop and bet the flop | "Your raise said 'strong hand'. Betting again keeps telling that story." |
| **Protection** | Ahead but vulnerable to many draws | "Make draws pay to see the next card." |
| **Pot control / showdown** | Medium hand, betting only gets called by better | "Check: your hand is good enough to show down, but not good enough to bet." |
| **Trap** | Very strong, and they bet into checks | "Check and let them bet for you." |
| **Good-price call** | Win chance ≥ the price needed | "The price is right." |
| **Fold** | Win chance < the price needed | "The price is too high." |

Each purpose gets a **"Why" row** on the card, built from the hand-vs-range groups, so it always names hands.

**Value bet**
> **Why bet? For value.** You beat most hands that will call: K♣J♣, Q♠J♠, T♠T♦, and flush draws like K♥Q♥. A ¾-pot bet gets called by all of them. If you check, they often check behind and pay you nothing.

**Bluff**
> **Why bet? As a bluff.** Your A♣5♣ almost never wins if you check. A half-pot bet only has to work **1 time in 3**. Their range here is mostly weak pairs (8♣7♣, 6♠6♦), and those fold to a bet about half the time, so the bluff makes money.
> Good bluffs: they tell a believable story (you raised before the flop, and the Ace on the turn fits), you're against 1 player rather than 3, and you hold a card that blocks their best hands (your A♣ means fewer A-x hands for them).

**Continuation bet**
> **Why bet? A continuation bet.** You raised before the flop, so they put you on hands like A-K, A-Q and big pairs. This K♠7♦2♣ flop fits that story much better than theirs: they called with hands like 9-8 and 6-6 that missed. A small bet (⅓ pot) only needs to work **1 time in 4**, and it usually does.
> **When not to:** on low, connected flops like 8♥7♥6♣, which hit the caller's hands far more than yours. Check more there.

**Semi-bluff**
> **Why bet? A semi-bluff.** You have a flush draw (9 outs). You'll hit it about 1 time in 5 on the turn, and about 1 time in 3 by the river. Betting wins right away when they fold, and when they call you still have those chances.

**Why not bet (pot control)**
> **Why check?** Your second pair beats their bluffs, but if you bet, only better hands call (K♣J♣, Q♠J♠) and the bluffs fold. Checking keeps the pot small and still beats their bluffs at the end.

---

## 5. Other beginner aids

- **Outs and improving:** "You have 8 outs (any 9 or any 4). That's about 1 in 6 next card, and 1 in 3 by the river."
- **Board-scariness line:** "Three hearts on board: any single heart beats your two pair. A♥ alone has the best possible hand."
- **The nuts:** on each street, name the best possible hand and which of their likely hands make it.
- **Tappable glossary:** `CoachText.tsx` already highlights terms like *equity*, *pot odds* and *bluff*. Make them tappable, each with a one-line definition and an example.
- **"Lesson of the hand":** tag each decision with its concept (value bet, bluff, c-bet, pot odds, multiway, position). The session learning panel then says "You missed 4 value bets this session: here's the idea again" instead of only counting mistakes.
- **Quiz mode (later):** show a past spot and ask "Does your hand beat what they likely have?" before revealing the ladder. This directly trains the skill you said you struggle with.

---

## 6. New coach card layout

Shown in order. Every row is short, and "Show the maths" keeps the detail.

1. **Verdict**, e.g. "✓ Good bet: for value"
2. **📊 How strong is your hand?**: one line ("You beat about 7 in 10 of Late's likely hands") plus a mini ladder
3. **👀 What they likely have**: example hands, and their bet as a share of the pot
4. **💰 The price**: what you risk, what you win, and how often you need to win
5. **❓ Why this play**: the purpose plus the hands that call or fold
6. **💡 Next time**: one rule of thumb
7. *Show the maths* (collapsed): win chance, ranges, EV

Before the flop, row 2 becomes "Where your hand ranks" (it already exists as `chart`, e.g. "top 12% of starting hands"), with examples of hands that are ahead of you and behind you.

---

## 7. Phases

### Phase A: foundations (no UI change yet) ✅ done
- `src/ai/handVsRange.ts`: groups, shares, example combos with suits, outs, multiway combination
- `src/ai/betPurpose.ts`: purpose classifier
- `src/ai/plain.ts`: `potFraction()` ("three-quarters of the pot"), `priceSentence()`, an outs helper. Move `potShare()` here from `plainCoach.ts`
- Tests:
  - group shares add up to 100%
  - examples never use your cards or the board
  - draw examples match the board's suit
  - purpose labels on fixed spots (e.g. top pair on a dry board = value; air on a K-high flop after raising first = c-bet)

### Phase B: after-hand coach rewrite ✅ done
- Add `strength`, `why`, `price` and `examples` fields to `PlainCoaching`. Keep `headline` and `tip`
- Rewrite `tableLine()` to use example hands, and the `mathsLine()` wording to use pot shares
- New rows in `CoachCard.tsx`. Mini ladder component in `ReviewViewer` too
- Update `coachWording.test.ts` / `coachConsistency.test.ts`. Add a check that no plain-mode sentence about an opponent lacks an example hand or a pot share

### Phase C: live "Hand helper" (optional setting) ✅ done
- A **Hand helper** toggle with three settings: **Off / Hand strength / Hand strength + suggestion**
  - *Hand strength* shows the ladder, the hands they likely have, and the price, but not what to do. You make the decision and the coach marks it afterwards
  - *Hand strength + suggestion* also shows the best play and its purpose ("Bet ½ pot, for value: worse Jacks call")
  - It's a switch on the table screen, not just in setup, so you can flip between the two modes mid-session (e.g. guess first, then turn on suggestions to check). The choice is saved with the session
  - Default for new players: *Hand strength*
- Runs in the existing Web Worker (`worker.ts`, `aiClient.ts`) using only your view (`publicView` for your seat), so fair play holds. It never sees opponents' cards
- Bet buttons labelled as shares of the pot

### Phase D: learning layer ✅ done
- Concept tags and "lesson of the hand"
- Tappable glossary
- Quiz mode from past hands

Phase A + B already fixes the "example hands" and "bets as pot share" requests and adds value, bluff and c-bet reasoning. Phase C is the biggest win for "I don't know how good my hand is" *while playing*.

---

## Notes and risks

- **Example hands must be honest.** Only show combos with real weight in the range, and say "hands like". These are estimates of what a player *would* do, not what they hold.
- **Keep text short.** Each row should be at most ~2 sentences on the table screen. The longer "why" goes in the review screen.
- **Live help is a choice.** Both helper modes are toggleable at any time. The stats panel notes which hands were played with help on, so you can compare.
- **Next.js in this repo is non-standard** (see `AGENTS.md`): read `node_modules/next/dist/docs/` before the UI work in Phases B and C.


## Readability rework (after play-testing)

Feedback: the ladder bars said "they could have almost anything", the combo
lists (K♥Q♥, Q♠J♠…) were hard to read, a two-player pot only talked about one
player, and "check and give up" made no sense when you could still win.

Changes:
- **How strong?** is now short lines, one idea each:
  1. The verdict: "You're probably behind. You have ace-high (no pair yet), and one of the 2 players beats it right now about 2 times in 3."
  2. What beats you, in words a player would use, with ranks only (suits only for flushes): "any Jack (Q-J, K-J), a pocket pair (6-6), any 9 (A-9)…"
  3. A line for **every** player still in: what they did and how often they hold one of those hands. "Kofi checked on the flop: holds one of these about 1 time in 3." "Paul called before the flop, and hasn't acted yet on the flop: …"
  4. The cards that help, named: "any Ace or King (6 cards) would probably put you ahead".
- The ladder bars are gone from the helper, the coach card and the quiz.
- A new check purpose, **Check: see a free card**, for hands that are behind but can still win (about 1 time in 4 or better, or 4+ helping cards). "Give up" is kept for hands with little hope, and now says what to do next. It comes with a lesson.
