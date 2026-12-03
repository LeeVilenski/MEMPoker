import { fullDeck, parseCards, type Card } from "@/engine/cards";

/**
 * Build a deck that deals `holes` (in deal order: left of the button first)
 * and then the given board. Hole cards are dealt one at a time in two rounds.
 */
export function riggedDeck(holes: string[], board: string): Card[] {
  const hs = holes.map(parseCards);
  const b = parseCards(board);
  const order: Card[] = [];
  for (let r = 0; r < 2; r++) for (const h of hs) order.push(h[r]);
  const used0 = new Set([...order, ...b]);
  const burns = fullDeck().filter((c) => !used0.has(c)).slice(0, 3);
  order.push(burns[0], ...b.slice(0, 3), burns[1], b[3], burns[2], b[4]);
  const used = new Set(order);
  return [...order, ...fullDeck().filter((c) => !used.has(c))];
}
