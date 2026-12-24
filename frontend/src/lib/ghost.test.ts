import { describe, expect, it } from "vitest";

import { distanceAt, evenGhost, gapToGhost, gapWords, timeAt } from "./ghost";

const mine = [{ d: 0, s: 0 }, { d: 1000, s: 300 }, { d: 2000, s: 590 }, { d: 3000, s: 900 }];

describe("ghost", () => {
  it("reads time and distance between samples", () => {
    expect(timeAt(mine, 500)).toBe(150);
    expect(timeAt(mine, 3001)).toBeNull();
    expect(distanceAt(mine, 445)).toBe(1500);
    expect(distanceAt(mine, 5000)).toBe(3000);
  });

  it("is ahead when the ghost needed longer, and silent past its finish", () => {
    expect(gapToGhost(mine, evenGhost(2000, 600))).toEqual([0, 0, 10, null]);
  });

  it("says it in words", () => {
    expect(gapWords(12)).toBe("0:12 ahead");
    expect(gapWords(-65)).toBe("1:05 behind");
    expect(gapWords(0.2)).toBe("level");
  });
});
