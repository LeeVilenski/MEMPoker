/**
 * Poker words in plain English, each with a one-line meaning and an
 * example. The coach's text links the first mention of each term to its
 * entry, so you can tap a word you don't know.
 */
export interface GlossaryEntry {
  term: string;
  meaning: string;
  example?: string;
}

export const GLOSSARY: GlossaryEntry[] = [
  { term: "value bet", meaning: "A bet made because worse hands will call it.", example: "Top pair, good kicker betting into players who'll call with weaker pairs." },
  { term: "semi-bluff", meaning: "A bet with a draw: it wins if they fold now, and can still win if you hit.", example: "Betting K♥Q♥ on J♥8♥3♣ with a flush draw." },
  { term: "bluff", meaning: "A bet made because better hands will fold to it.", example: "Betting on the river with a missed draw to make a pair fold." },
  { term: "continuation bet", meaning: "Raising before the flop, then betting the flop too, keeping up the 'strong hand' story. Also called a c-bet." },
  { term: "c-bet", meaning: "Short for continuation bet: raising before the flop, then betting the flop too." },
  { term: "protection bet", meaning: "A bet with a hand that's ahead now but can be caught, to make draws pay to see more cards." },
  { term: "pot control", meaning: "Checking a medium hand to keep the pot small, because betting only gets called by better hands." },
  { term: "check-raise", meaning: "Checking, then raising after someone bets. Shows a lot of strength (or a brave bluff)." },
  { term: "trap", meaning: "Checking a very strong hand so the other player bets for you." },
  { term: "pot odds", meaning: "The price of a call: what you pay compared with what you can win.", example: "Call 100 to win 300: you need to win 1 time in 4." },
  { term: "the price", meaning: "What a call costs compared with what you can win, and so how often you need to win to make it pay." },
  { term: "outs", meaning: "The cards still to come that would give you the best hand.", example: "A flush draw has 9 outs: the 9 cards of your suit left in the deck." },
  { term: "flush draw", meaning: "Four cards of one suit, needing one more to make a flush." },
  { term: "straight draw", meaning: "Four cards in a row (or nearly), needing one more to make a straight." },
  { term: "draw", meaning: "A hand that isn't made yet but can become strong with the right card, like four to a flush." },
  { term: "top pair", meaning: "Pairing the highest card on the board.", example: "A♠J♦ on J♥8♥3♣." },
  { term: "overpair", meaning: "A pocket pair higher than every card on the board.", example: "Q♠Q♦ on J♥8♥3♣." },
  { term: "kicker", meaning: "Your other card when two players have the same pair: the higher one wins.", example: "A-J beats K-J on a J-high board." },
  { term: "three of a kind", meaning: "Three cards of the same rank. With a pocket pair it's called a set." },
  { term: "set", meaning: "Three of a kind made with a pocket pair: one more of your pair's rank on the board. Very strong and well hidden.", example: "7♣7♦ on J♠9♠7♥." },
  { term: "pocket pair", meaning: "Your two cards are a pair, like 6-6." },
  { term: "free card", meaning: "Seeing the next card without paying, because everyone checked." },
  { term: "two pair", meaning: "Two different pairs, like Jacks and Eights." },
  { term: "showdown", meaning: "When the betting ends and the remaining players show their cards to see who wins." },
  { term: "all-in", meaning: "Betting every chip you have left." },
  { term: "big blind", meaning: "The bigger forced bet, posted before the cards are dealt. Bets are often measured in big blinds." },
  { term: "small blind", meaning: "The smaller forced bet, posted by the player left of the dealer." },
  { term: "dealer seat", meaning: "The best seat: after the flop you act last, so you see what everyone else does first." },
  { term: "out of position", meaning: "Acting before your opponent after the flop, so you decide without seeing what they do." },
  { term: "in position", meaning: "Acting after your opponent, which lets you see what they do before you decide." },
  { term: "limp", meaning: "Just calling the big blind before the flop instead of raising. Usually weak." },
  { term: "re-raise", meaning: "Raising after someone else has already raised. Also called a 3-bet before the flop." },
  { term: "equity", meaning: "Your share of the pot on average: how often you'd win if the hand played out." },
  { term: "range", meaning: "All the hands a player could have, given how they've bet." },
  { term: "fold equity", meaning: "The extra you win from bets because the other player sometimes folds." },
];

const ESCAPE = /[.*+?^${}()|[\]\\]/g;

/** One regex that finds any term, longest first so "semi-bluff" wins over "bluff". */
export const GLOSSARY_PATTERN = new RegExp(
  `\\b(${[...GLOSSARY].sort((a, b) => b.term.length - a.term.length).map((g) => g.term.replace(ESCAPE, "\\$&")).join("|")})(?:s|es)?\\b`,
  "gi",
);

export function lookup(term: string): GlossaryEntry | undefined {
  const t = term.toLowerCase();
  return GLOSSARY.find((g) => g.term === t);
}
