import { prettyCard, type Card } from "@/engine/cards";

const SUIT_SYMBOL: Record<Card[1], string> = { c: "♣", d: "♦", h: "♥", s: "♠" };

export function CardView({ card, hidden, size = "md", animateDeal = false }: { card?: Card; hidden?: boolean; size?: "sm" | "md" | "lg"; animateDeal?: boolean }) {
  if (hidden || !card) return <span className={`card back ${size}`} aria-label="face-down card" />;
  const suit = card[1];
  const red = suit === "h" || suit === "d";
  const rank = card[0] === "T" ? "10" : card[0];
  return (
    <span className={`card face ${size} ${red ? "red" : ""} suit-${suit}`} aria-label={prettyCard(card)} title={prettyCard(card)}>
      <span className="card-rank" aria-hidden="true">{rank}</span>
      <span className="card-suit" aria-hidden="true">{SUIT_SYMBOL[suit]}</span>
    </span>
  );
}

export function EmptySlot({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  return <span className={`card slot ${size}`} />;
}
