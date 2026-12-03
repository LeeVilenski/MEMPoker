import { describe, expect, it } from "vitest";
import { parseCards } from "@/engine/cards";
import { handLabel } from "./Table";

const L = (hole: string, board: string) => handLabel(parseCards(hole), board ? parseCards(board) : []);

describe("hand label", () => {
  it("shows the hand class preflop", () => {
    expect(L("Ah Kh", "")).toBe("AKs");
    expect(L("7c 7d", "")).toBe("77");
  });
  it("names made hands and draws after the flop", () => {
    expect(L("Kh Qd", "Ks 7c 2h")).toBe("Pair of Kings");
    expect(L("Ah 5h", "Kh 9h 2c")).toBe("No pair + flush draw");
    expect(L("9c 8d", "7h 6s 2c")).toBe("No pair + open-ended straight draw");
    expect(L("Kh Qd", "Ks Qc 2h")).toBe("Two Pair, Kings and Queens");
    expect(L("Ah 2h", "Kh 9h 4h")).toBe("Flush, Ace high");
    expect(L("3c 4d", "Ks Kh 9c")).toBe("Board pair only");
  });
});
