/** Plain-English descriptions of log entries, for the hand log and review. */
import { prettyCard, type Card } from "./cards";
import type { HandState, LogEntry } from "./types";
import { potShare, seatName } from "@/ai/plain";

const cards = (cs: Card[]) => cs.map(prettyCard).join(" ");
const pct = (x: number) => `${Math.round(x * 100)}%`;
const n0 = (x: number) => x.toLocaleString("en-GB");
const STREET: Record<string, string> = { flop: "Flop", turn: "Turn", river: "River", preflop: "Preflop" };

/** `friendly`: plain seat names ("Dealer", "Big blind", "Early") and fewer numbers. */
export function describeEntry(e: LogEntry, state: Pick<HandState, "players" | "config">, friendly = false): string {
  const who = (id: string) => {
    const p = state.players.find((x) => x.id === id)!;
    return `${p.name} (${friendly ? seatName(p.position) : p.position})`;
  };
  switch (e.kind) {
    case "blind":
      return `${who(e.playerId)} posts ${e.blind === "ANTE" ? "ante" : friendly ? (e.blind === "SB" ? "small blind" : "big blind") : e.blind} ${e.amount}${e.isAllIn ? " (all-in)" : ""}`;
    case "action": {
      const allIn = e.isAllIn ? " — all-in" : "";
      switch (e.action) {
        case "fold":
          return `${who(e.playerId)} folds`;
        case "check":
          return `${who(e.playerId)} checks`;
        case "call":
          return friendly ? `${who(e.playerId)} calls ${e.amount}${allIn}` : `${who(e.playerId)} calls ${e.amount}${allIn} · pot odds ${pct(e.potOdds ?? 0)}`;
        case "bet":
          return friendly
            ? `${who(e.playerId)} bets ${n0(e.to)} (${potShare((e.potFraction ?? 0) * 100, 100)})${allIn}`
            : `${who(e.playerId)} bets ${e.to} (${pct(e.potFraction ?? 0)} pot)${allIn}`;
        case "raise":
          return e.street === "preflop"
            ? `${who(e.playerId)} raises to ${e.to} (${+(e.to / state.config.bigBlind).toFixed(1)}${friendly ? "× the big blind" : " BB"})${allIn}`
            : friendly
              ? `${who(e.playerId)} raises to ${n0(e.to)} (raising by ${potShare((e.potFraction ?? 0) * 100, 100)})${allIn}`
              : `${who(e.playerId)} raises to ${e.to} (${pct(e.potFraction ?? 0)} pot)${allIn}`;
      }
      return "";
    }
    case "street":
      return `— ${STREET[e.street]}: ${cards(e.board)} · pot ${friendly ? n0(e.pot) : e.pot}`;
    case "uncalled":
      return `${e.amount} uncalled returned to ${who(e.playerId)}`;
    case "showdown":
      return `${who(e.playerId)} shows ${cards(e.cards)} — ${e.description}`;
    case "award":
      return `${who(e.playerId)} wins ${e.amount} from ${e.potLabel.toLowerCase()}${e.description ? ` with ${e.description}` : ""}`;
  }
}
