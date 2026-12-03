/** Plain-English descriptions of log entries, for the hand log and review. */
import { prettyCard, type Card } from "./cards";
import type { HandState, LogEntry } from "./types";

const cards = (cs: Card[]) => cs.map(prettyCard).join(" ");
const pct = (x: number) => `${Math.round(x * 100)}%`;
const STREET: Record<string, string> = { flop: "Flop", turn: "Turn", river: "River", preflop: "Preflop" };

export function describeEntry(e: LogEntry, state: Pick<HandState, "players" | "config">): string {
  const who = (id: string) => {
    const p = state.players.find((x) => x.id === id)!;
    return `${p.name} (${p.position})`;
  };
  switch (e.kind) {
    case "blind":
      return `${who(e.playerId)} posts ${e.blind === "ANTE" ? "ante" : e.blind} ${e.amount}${e.isAllIn ? " (all-in)" : ""}`;
    case "action": {
      const allIn = e.isAllIn ? " — all-in" : "";
      switch (e.action) {
        case "fold":
          return `${who(e.playerId)} folds`;
        case "check":
          return `${who(e.playerId)} checks`;
        case "call":
          return `${who(e.playerId)} calls ${e.amount}${allIn} · pot odds ${pct(e.potOdds ?? 0)}`;
        case "bet":
          return `${who(e.playerId)} bets ${e.to} (${pct(e.potFraction ?? 0)} pot)${allIn}`;
        case "raise":
          return e.street === "preflop"
            ? `${who(e.playerId)} raises to ${e.to} (${+(e.to / state.config.bigBlind).toFixed(1)} BB)${allIn}`
            : `${who(e.playerId)} raises to ${e.to} (${pct(e.potFraction ?? 0)} pot)${allIn}`;
      }
      return "";
    }
    case "street":
      return `— ${STREET[e.street]}: ${cards(e.board)} · pot ${e.pot}`;
    case "uncalled":
      return `${e.amount} uncalled returned to ${who(e.playerId)}`;
    case "showdown":
      return `${who(e.playerId)} shows ${cards(e.cards)} — ${e.description}`;
    case "award":
      return `${who(e.playerId)} wins ${e.amount} from ${e.potLabel.toLowerCase()}${e.description ? ` with ${e.description}` : ""}`;
  }
}
