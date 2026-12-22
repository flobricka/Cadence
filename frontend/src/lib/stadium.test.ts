import { describe, expect, it } from "vitest";

import { locate, makeStadium, pointAt } from "./stadium";

const wide = makeStadium(1000, 400, 50); // straight 600, radius 150

describe("stadium geometry", () => {
  it("starts at the end of the home straight and runs anticlockwise", () => {
    const start = pointAt(wide, 0);
    expect(start.x).toBeCloseTo(800);
    expect(start.y).toBeCloseTo(350);
    const bend = Math.PI * 150;
    const apex = pointAt(wide, bend / 2 / (1200 + 2 * bend));
    expect(apex.x).toBeCloseTo(950);
    expect(apex.y).toBeCloseTo(200);
    const half = pointAt(wide, 0.5);
    expect(half.x).toBeCloseTo(200);
    expect(half.y).toBeCloseTo(50);
  });

  it("offsets outward along the normal", () => {
    expect(pointAt(wide, 0.999, 20).y).toBeCloseTo(370);
    expect(pointAt(wide, 0.499, 20).y).toBeCloseTo(30);
  });

  it("finds the lap position under a point, in both orientations", () => {
    for (const s of [wide, makeStadium(360, 560, 40)]) {
      const p = pointAt(s, 0.3, -18);
      const hit = locate(s, p.x, p.y);
      expect(hit.t).toBeCloseTo(0.3, 2);
      expect(hit.offset).toBeCloseTo(-18, 0);
    }
  });
});
