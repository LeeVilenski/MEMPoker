/**
 * Bot personalities. All use the same range-reading engine; they differ in
 * how wide they play and how their style shifts the choice between options.
 */
import type { BotProfile } from "./rangeBot";

export type ProfileKey = "tag" | "rock" | "lag" | "station" | "maniac";

export interface ProfileInfo {
  key: ProfileKey;
  label: string;
  profile: BotProfile;
  description: string;
  /** How to beat this player type. */
  exploit: string;
}

export const PROFILES: Record<ProfileKey, ProfileInfo> = {
  tag: {
    key: "tag",
    label: "Solid Reg",
    profile: { name: "Solid Reg", looseness: 1, aggression: 0, temperature: 0.025 },
    description: "Tight-aggressive. Plays standard ranges and bets when the maths says so.",
    exploit: "Hard to exploit. Avoid bluffing too often into them and respect big river bets.",
  },
  rock: {
    key: "rock",
    label: "Rock",
    profile: { name: "Rock", looseness: 0.6, aggression: -0.5, temperature: 0.02, callBias: -0.04, bluffBias: -0.08 },
    description: "Very tight and cautious. Rarely bluffs, folds a lot.",
    exploit: "Steal their blinds and bluff them more. When they bet big, believe them and fold.",
  },
  lag: {
    key: "lag",
    label: "LAG",
    profile: { name: "LAG", looseness: 1.45, aggression: 0.6, temperature: 0.035, bluffBias: 0.05 },
    description: "Loose-aggressive. Plays lots of hands and puts pressure on with bets and raises.",
    exploit: "Call down lighter with decent hands, and re-raise their opens with strong ones.",
  },
  station: {
    key: "station",
    label: "Calling Station",
    profile: { name: "Calling Station", looseness: 1.6, aggression: -0.6, temperature: 0.03, callBias: 0.1, bluffBias: -0.06, limpRate: 0.6 },
    description: "Loose-passive. Limps and calls far too much, rarely raises.",
    exploit: "Don't bluff them. Bet your good hands for value, bigger than usual. When they raise, they have it.",
  },
  maniac: {
    key: "maniac",
    label: "Maniac",
    profile: { name: "Maniac", looseness: 2, aggression: 1.4, temperature: 0.05, bluffBias: 0.1 },
    description: "Hyper-aggressive. Bets and raises constantly, often with nothing.",
    exploit: "Let them bluff: check and call with good hands rather than raising. Tighten up and trap.",
  },
};

export const PROFILE_KEYS = Object.keys(PROFILES) as ProfileKey[];

const NAMES = ["Dave", "Priya", "Marco", "Sian", "Kofi", "Hannah", "Tomasz", "Aisha", "Gareth", "Mei", "Olu", "Bex", "Rhys", "Nina", "Callum", "Yusuf"];

/** Pick bot names and styles for a table. `mix` controls the spread of styles. */
export function makeLineup(count: number, mix: "mixed" | "solid", rng: () => number): { name: string; profile: ProfileKey }[] {
  const names = [...NAMES];
  const out: { name: string; profile: ProfileKey }[] = [];
  // A realistic mixed table: mostly regs and rocks, a couple of looser players.
  const pool: ProfileKey[] = ["tag", "tag", "rock", "lag", "station", "maniac", "tag", "rock", "station"];
  for (let i = 0; i < count; i++) {
    const name = names.splice(Math.floor(rng() * names.length), 1)[0];
    const profile: ProfileKey = mix === "solid" ? "tag" : pool.splice(Math.floor(rng() * pool.length), 1)[0] ?? "tag";
    out.push({ name, profile });
  }
  return out;
}
