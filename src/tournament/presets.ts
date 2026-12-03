/**
 * Real WSOP events as one-tap tournament settings.
 *
 * Field sizes, buy-ins, starting stacks, table sizes and paid places are from
 * the most recent edition (PokerNews / Card Player). Level lengths are scaled:
 * live levels last 60–120 minutes (~30 hands an hour), which would make the
 * Main Event thousands of hands, so we keep the ratios between events instead
 * (2-hour levels → 24 hands, 90 minutes → 18, 60 minutes → 12).
 */
export type Currency = "£" | "$" | "€";

export interface EventPreset {
  id: string;
  name: string;
  year: number;
  field: number;
  buyIn: number;
  currency: Currency;
  tableSize: number;
  /** Starting stack in big blinds at the first level. */
  stackBB: number;
  handsPerLevel: number;
  /** Real number of paid places, when known. */
  paid?: number;
  mix: "mixed" | "solid";
  note: string;
}

export const PRESETS: EventPreset[] = [
  {
    id: "wsop-main",
    name: "WSOP Main Event",
    year: 2026,
    field: 9208,
    buyIn: 10000,
    currency: "$",
    tableSize: 9,
    stackBB: 300,
    handsPerLevel: 24,
    paid: 1383,
    mix: "mixed",
    note: "The big one: 60,000 chips at 100/200, two-hour levels, a field of pros and qualifiers. A marathon: expect 900+ hands if you go deep.",
  },
  {
    id: "wsope-main",
    name: "WSOP Europe Main Event",
    year: 2025,
    field: 659,
    buyIn: 10350,
    currency: "€",
    tableSize: 8,
    stackBB: 333,
    handsPerLevel: 18,
    paid: 99,
    mix: "mixed",
    note: "Rozvadov's last WSOPE Main (it moves to Prague in 2026): 100,000 chips at 100/300, 90-minute levels, 8-handed.",
  },
  {
    id: "wsope-mini",
    name: "WSOP Europe Mini Main",
    year: 2025,
    field: 1293,
    buyIn: 1350,
    currency: "€",
    tableSize: 8,
    stackBB: 150,
    handsPerLevel: 12,
    mix: "mixed",
    note: "The affordable European main: a mix of regulars and recreational players.",
  },
  {
    id: "wsope-colossus",
    name: "WSOP Europe Colossus",
    year: 2025,
    field: 2765,
    buyIn: 550,
    currency: "€",
    tableSize: 9,
    stackBB: 100,
    handsPerLevel: 10,
    mix: "mixed",
    note: "Big field, low buy-in, faster structure.",
  },
  {
    id: "hr-25k",
    name: "$25,000 High Roller",
    year: 2026,
    field: 345,
    buyIn: 25000,
    currency: "$",
    tableSize: 8,
    stackBB: 150,
    handsPerLevel: 12,
    mix: "solid",
    note: "150,000-chip stacks, one-hour levels, 8-handed. A field of elite pros: all opponents are solid regs.",
  },
  {
    id: "hr-25k-6max",
    name: "$25,000 6-Handed High Roller",
    year: 2025,
    field: 336,
    buyIn: 25000,
    currency: "$",
    tableSize: 6,
    stackBB: 150,
    handsPerLevel: 12,
    mix: "solid",
    note: "Short-handed: more blinds per orbit, wider ranges, more aggression.",
  },
  {
    id: "hr-50k",
    name: "$50,000 High Roller",
    year: 2026,
    field: 167,
    buyIn: 50000,
    currency: "$",
    tableSize: 8,
    stackBB: 150,
    handsPerLevel: 12,
    mix: "solid",
    note: "Smaller, tougher field of high-stakes regulars.",
  },
  {
    id: "hr-100k",
    name: "$100,000 High Roller",
    year: 2026,
    field: 115,
    buyIn: 100000,
    currency: "$",
    tableSize: 8,
    stackBB: 150,
    handsPerLevel: 12,
    mix: "solid",
    note: "Six-figure buy-in, around a dozen tables to start.",
  },
  {
    id: "shr-250k",
    name: "$250,000 Super High Roller",
    year: 2026,
    field: 56,
    buyIn: 250000,
    currency: "$",
    tableSize: 8,
    stackBB: 200,
    handsPerLevel: 12,
    paid: 9,
    mix: "solid",
    note: "The biggest buy-in of the summer: 56 entries, 9 paid, the money bubble bursts at the final table.",
  },
];
