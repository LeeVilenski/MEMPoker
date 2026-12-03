import { describe, expect, it } from "vitest";
import { pushWidth } from "@/ai/likelihood";
import { blindLevels, bubbleFactorICM, icm, mRatio, paidPlaces, payouts, zoneFor } from "./structure";

describe("structure", () => {
  it("blind levels rise with nice numbers and BB antes", () => {
    const lv = blindLevels(20);
    expect(lv[0]).toEqual({ level: 1, sb: 100, bb: 200, ante: 200 });
    for (let i = 1; i < lv.length; i++) expect(lv[i].bb).toBeGreaterThan(lv[i - 1].bb);
    expect(lv[19].bb).toBe(20000);
    for (const l of lv) expect(l.sb * 2).toBe(l.bb);
  });

  it("payouts sum to the prize pool and are non-increasing", () => {
    for (const field of [2, 6, 9, 18, 45, 180, 1000, 2000]) {
      const p = payouts(field, 1000);
      expect(p.length).toBe(paidPlaces(field));
      expect(p.reduce((a, b) => a + b, 0)).toBe(field * 1000);
      for (let i = 1; i < p.length; i++) expect(p[i]).toBeLessThanOrEqual(p[i - 1]);
    }
    const big = payouts(1000, 1000);
    expect(big.at(-1)).toBeGreaterThanOrEqual(1500);
    expect(big[0]).toBeGreaterThan(big[1]);
  });
});

describe("ICM", () => {
  it("equal stacks get equal equity and it sums to the prize pool", () => {
    const e = icm([1000, 1000, 1000], [50, 30, 20]);
    e.forEach((x) => expect(x).toBeCloseTo(100 / 3, 6));
  });
  it("chip leader's equity is less than proportional to chips", () => {
    const prizes = [50, 30, 20];
    const e = icm([7000, 2000, 1000], prizes);
    expect(e.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 6);
    expect(e[0]).toBeLessThan(70);
    expect(e[2]).toBeGreaterThan(10);
  });
  it("bubble factor is above 1 on the bubble and 1 winner-take-all", () => {
    const stacks = [5000, 3000, 2000, 1000]; // 4 left, 3 paid
    expect(bubbleFactorICM(stacks, [50, 30, 20], 1, 2)).toBeGreaterThan(1.3);
    expect(bubbleFactorICM([3000, 3000], [100], 0, 1)).toBeCloseTo(1, 6);
  });
});

describe("stack health", () => {
  it("M and zones", () => {
    const lv = { level: 1, sb: 100, bb: 200, ante: 200 };
    expect(mRatio(10000, lv)).toBe(20);
    expect(zoneFor(25).zone).toBe("green");
    expect(zoneFor(4).zone).toBe("red");
  });
  it("push widths widen with shorter stacks and later position", () => {
    expect(pushWidth(10, 1, false)).toBeGreaterThan(pushWidth(10, 8, false));
    expect(pushWidth(5, 4, false)).toBeGreaterThan(pushWidth(12, 4, false));
    expect(pushWidth(10, 8, false)).toBeLessThan(0.2);
  });
});
