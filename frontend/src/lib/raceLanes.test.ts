import { describe, expect, it } from "vitest";

import type { Effort } from "../api/types";
import { lanePositions, laneWindow, markStep, paceBand } from "./raceLanes";

const effort = (best: number | null, target: number): Effort => ({
  label: "5K",
  distance_m: 5000,
  best_time_s: best,
  best_pace_s_per_km: null,
  activity_id: null,
  achieved_at: null,
  target_time_s: target,
  time_gap_s: null,
  pace_gap_s_per_km: null,
});

describe("race lanes", () => {
  it("scales the window to the widest gap", () => {
    expect(laneWindow([effort(1250, 1125), effort(1140, 1140)])).toBeCloseTo(0.2);
    expect(laneWindow([effort(null, 1140)])).toBe(0.08);
  });

  it("puts the slower runner behind when the goal crosses the line", () => {
    const end = lanePositions(1250, 1125, 0.2, 1);
    expect(end.target).toBe(1);
    expect(end.you).toBeCloseTo(0.5);
    expect(lanePositions(1100, 1140, 0.2, 1).you).toBeCloseTo(1);
    expect(lanePositions(null, 1140, 0.2, 1).you).toBeNull();
  });

  it("builds an even pace band that ends on the goal time", () => {
    const band = paceBand(21097.5, 5400);
    expect(band).toHaveLength(22);
    expect(band[0]?.time).toBeCloseTo(255.95, 1);
    expect(band.at(-1)).toMatchObject({ label: "Finish", time: 5400 });
    expect(paceBand(5000, 1140)).toHaveLength(5);
  });

  it("chooses round distance marks", () => {
    expect(markStep(800)).toBe(200);
    expect(markStep(3400)).toBe(1000);
  });
});
