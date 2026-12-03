/** Print realism stats for each structure. Run: npx tsx scripts/realism.ts */
import { measureMany } from "../src/tournament/realism";
const seeds = ["a", "b", "c", "d"];
for (const [speed, stackBB, field] of [["turbo", 100, 180], ["standard", 100, 180], ["deep", 200, 180], ["standard", 100, 1000], ["deep", 200, 1000]] as const) {
  const s = measureMany({ field, tableSize: 9, startingStack: stackBB * 200, speed, buyIn: 100, mix: "mixed" }, seeds);
  console.log(
    `${speed.padEnd(8)} ${String(stackBB).padStart(3)}BB field ${String(field).padStart(4)}: ` +
      `bubble avg ${s.avgBBAtBubble.toFixed(1)} BB | busts/table-hand approach ${s.approachRate.toFixed(3)} bubble ${s.bubbleRate.toFixed(3)} burst ${s.burstRate.toFixed(3)} | ` +
      `early ${(s.earlyBustShare * 100).toFixed(1)}% | ${s.hands.toFixed(0)} hands`,
  );
}
