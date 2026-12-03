import { prettyCard, type Card } from "@/engine/cards";

export function CardView({ card, hidden, size = "md" }: { card?: Card; hidden?: boolean; size?: "sm" | "md" | "lg" }) {
  if (hidden || !card) return <span className={`card back ${size}`} aria-label="face-down card" />;
  const red = card[1] === "h" || card[1] === "d";
  return <span className={`card ${size} ${red ? "red" : ""}`}>{prettyCard(card)}</span>;
}

export function EmptySlot({ size = "md" }: { size?: "sm" | "md" | "lg" }) {
  return <span className={`card slot ${size}`} />;
}
