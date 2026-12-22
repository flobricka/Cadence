import { describe, expect, it } from "vitest";

import { readStream, zoneOf, zoneShares } from "./runStream";

describe("run stream", () => {
  it("reads ISO timestamps and carries distance across gaps", () => {
    const samples = readStream(
      {
        splits: null,
        sample_count: 3,
        series: {
          timestamps: [
            "2026-12-01T07:00:00Z",
            "2026-12-01T07:00:05Z",
            "2026-12-01T07:00:12Z",
          ] as unknown as number[],
          distance: [0, null, 40],
          pace: [300, 5000, 320],
          hr: [120, 130, null],
        },
      },
      { distance_m: 40, duration_s: 12 },
    );
    expect(samples.map((s) => s.s)).toEqual([0, 5, 12]);
    expect(samples.map((s) => s.d)).toEqual([0, 0, 40]);
    expect(samples[1]?.pace).toBeNull(); // standing still
    expect(samples[2]?.hr).toBeNull();
  });

  it("thins long recordings but keeps the last sample", () => {
    const n = 5000;
    const samples = readStream(
      { splits: null, sample_count: n, series: { distance: Array.from({ length: n }, (_, i) => i) } },
      { distance_m: n - 1, duration_s: n },
      500,
    );
    expect(samples.length).toBeLessThanOrEqual(501);
    expect(samples.at(-1)?.d).toBe(n - 1);
  });

  it("returns nothing without a recording", () => {
    expect(readStream(null, { distance_m: 5000, duration_s: 1500 })).toEqual([]);
    expect(zoneShares([])).toBeNull();
  });

  it("places heart rates in zones", () => {
    expect([119, 120, 154, 169, 170].map(zoneOf)).toEqual([1, 2, 3, 4, 5]);
    expect(zoneShares([110, 130, 130, 180])).toEqual([0.25, 0.5, 0, 0, 0.25]);
  });
});
