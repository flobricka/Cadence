import { describe, expect, it } from "vitest";

import type { ActivitySummary } from "../api/types";
import { last30dKm, monthlyKmSeries, weeklyVolumePace } from "./analytics";

function activity(partial: Partial<ActivitySummary> & { start_time: string }): ActivitySummary {
  return {
    id: partial.id ?? 1,
    garmin_activity_id: null,
    sport: "running",
    title: "Run",
    start_time: partial.start_time,
    duration_s: 1800,
    moving_time_s: 1800,
    distance_m: partial.distance_m ?? 5000,
    elevation_gain_m: 20,
    avg_hr: 140,
    max_hr: 160,
    avg_pace_s_per_km: 300,
    calories: 300,
    source: "csv",
    has_streams: false,
  };
}

describe("analytics helpers", () => {
  it("sums last 30 days", () => {
    const now = new Date("2025-06-15T12:00:00Z");
    const activities = [
      activity({ start_time: "2025-06-10T08:00:00Z", distance_m: 10000 }),
      activity({ start_time: "2025-05-01T08:00:00Z", distance_m: 20000 }),
    ];
    expect(last30dKm(activities, now)).toBeCloseTo(10);
  });

  it("builds monthly series with zero baseline", () => {
    const series = monthlyKmSeries(
      [activity({ start_time: "2024-03-01T08:00:00Z", distance_m: 10000 })],
      2024,
      2024,
    );
    expect(series).toHaveLength(12);
    expect(series[2]?.km).toBeCloseTo(10);
    expect(series[0]?.km).toBe(0);
  });

  it("builds weekly volume points", () => {
    const now = new Date("2025-06-18T12:00:00Z");
    const points = weeklyVolumePace(
      [activity({ start_time: "2025-06-16T08:00:00Z", distance_m: 8000 })],
      4,
      now,
    );
    expect(points).toHaveLength(4);
    expect(points.some((p) => p.km > 0)).toBe(true);
  });
});
