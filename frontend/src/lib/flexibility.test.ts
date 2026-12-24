import { afterEach, describe, expect, it } from "vitest";

import type { Effort, Heatmap } from "../api/types";
import { formatClimb, formatDay, formatDistance, formatPace } from "./format";
import { laneClip } from "./laneChange";
import { againstLastYear, lensParts, runningTotal } from "./lens";
import { moveBlock, tidyOverview } from "./overview";
import { goalYears, parseTime, raceNear } from "./races";
import { paceBand } from "./raceLanes";
import { brokenRecords, currentBests, sameBests } from "./records";
import { DEFAULT_OVERVIEW } from "./settings";
import { setUnit } from "./units";

afterEach(() => setUnit("km"));

describe("miles", () => {
  it("converts distance, pace, climb and the pace band", () => {
    setUnit("mi");
    expect(formatDistance(16_093.44)).toBe("10 mi");
    expect(formatPace(300)).toBe("8:03/mi");
    expect(formatClimb(100)).toBe("328 ft");
    const band = paceBand(5000, 1140);
    expect(band.map((s) => s.label)).toEqual(["1 mi", "2 mi", "3 mi", "Finish"]);
    expect(band[0]?.time).toBeCloseTo(366.9, 1);
  });
});

describe("goals", () => {
  it("reads times and refuses typing slips", () => {
    expect(parseTime("19:00")).toBe(1140);
    expect(parseTime(" 1:30:05 ")).toBe(5405);
    for (const bad of ["", "19", "19:75", "1:60:00", "abc", "1:2:3:4"]) expect(parseTime(bad)).toBeNull();
  });

  it("names the years of the races", () => {
    expect(goalYears([{ race_date: null }])).toBeNull();
    expect(goalYears([{ race_date: "2027-05-02" }, { race_date: "2027-10-17" }])).toBe("2027");
    expect(goalYears([{ race_date: "2028-05-02" }, { race_date: "2027-10-17" }])).toBe("2027 and 2028");
  });

  it("matches a run to a race and keeps calendar days on their day", () => {
    expect(raceNear(5120)?.label).toBe("5K");
    expect(raceNear(7000)).toBeUndefined();
    expect(formatDay("2027-01-01")).toContain("2027");
  });
});

describe("new bests", () => {
  const effort = (label: string, best: number | null) =>
    ({ label, best_time_s: best, target_time_s: 1140, activity_id: 3 }) as Effort;

  it("celebrates an improvement, not a first time or a slower one", () => {
    const now = [effort("5K", 1192.4), effort("10K", 2600), effort("Half Marathon", 5800)];
    expect(brokenRecords({ "5K": 1214, "10K": 2571 }, now)).toEqual([
      { label: "5K", before: 1214, now: 1192, goal: 1140, activityId: 3 },
    ]);
    expect(currentBests([effort("5K", null), effort("10K", 2571.6)])).toEqual({ "10K": 2572 });
    expect(sameBests({ "5K": 1 }, { "5K": 1, "10K": 2 })).toBe(false);
  });
});

describe("the track", () => {
  const year = (y: number, metres: number[]): Heatmap => ({
    year: y,
    days: metres.map((m, i) => ({ day: `${y}-01-0${i + 1}`, distance_m: m, duration_s: m / 3, elevation_m: m / 100, count: m ? 1 : 0 })),
    current_streak: 0,
    longest_streak: 0,
    quiet_weeks: 0,
    total_distance_m: 0,
    total_duration_s: 0,
    total_activities: 3,
  });

  it("compares the same dates a year apart", () => {
    const now = year(2026, [5000, 0, 9000]);
    const then = year(2025, [4000, 4000, 20_000]);
    const totals = runningTotal(now.days, "distance");
    expect(totals).toEqual([5000, 5000, 14_000]);
    expect(againstLastYear(totals[0]!, "2026-01-01", then, "distance")).toBe("1 km ahead of 2025");
    expect(againstLastYear(totals[1]!, "2026-01-02", then, "distance")).toBe("3 km behind 2025");
    expect(againstLastYear(8000, "2026-01-02", then, "distance")).toBe("Level with 2025");
    expect(againstLastYear(1, "2026-01-01", null, "distance")).toBeNull();
  });

  it("gives each lens its unit", () => {
    expect(lensParts(7200, "time")).toEqual(["2", "h"]);
    expect(lensParts(1500, "time")).toEqual(["25", "min"]);
    expect(lensParts(320, "climb")).toEqual(["320", "m"]);
  });

  it("opens and closes the lane change on a full page", () => {
    expect(laneClip(0)).not.toContain("100.00%");
    expect(laneClip(1).match(/100\.00%/g)).toHaveLength(10);
    expect(laneClip(1, true).match(/(?<!\d)0\.00%/g)).toHaveLength(10);
  });
});

describe("overview layout", () => {
  it("moves a block and repairs a saved layout", () => {
    expect(moveBlock(DEFAULT_OVERVIEW, "archive", "week").map((b) => b.id).slice(0, 2)).toEqual(["archive", "week"]);
    const odd = [{ id: "goals", wide: false, hidden: true }, { id: "gone", wide: true, hidden: false }, { id: "goals", wide: true, hidden: false }];
    const tidy = tidyOverview(odd as never);
    expect(tidy).toHaveLength(6);
    expect(tidy[0]).toEqual({ id: "goals", wide: false, hidden: true });
  });
});
