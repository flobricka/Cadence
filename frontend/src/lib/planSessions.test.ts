import { describe, expect, it } from "vitest";

import type { TrainingPlanSession } from "../api/types";
import { sortPlanSessions } from "./planSessions";

function session(
  partial: Pick<TrainingPlanSession, "id" | "week_number" | "day_of_week"> & {
    focus?: string;
  },
): TrainingPlanSession {
  return {
    id: partial.id,
    week_number: partial.week_number,
    day_of_week: partial.day_of_week,
    focus: partial.focus ?? null,
    planned_distance_m: null,
    planned_duration_s: null,
    zones: null,
    notes: null,
    completed_activity_id: null,
    created_at: "2025-10-01T00:00:00Z",
  };
}

describe("sortPlanSessions", () => {
  it("orders by week then Mon→Sun", () => {
    const ordered = sortPlanSessions([
      session({ id: 1, week_number: 1, day_of_week: 5, focus: "Fri" }),
      session({ id: 2, week_number: 1, day_of_week: 6, focus: "Sat" }),
      session({ id: 3, week_number: 1, day_of_week: 3, focus: "Wed" }),
      session({ id: 4, week_number: 1, day_of_week: 1, focus: "Mon" }),
      session({ id: 5, week_number: 2, day_of_week: 2, focus: "Tue" }),
    ]);
    expect(ordered.map((s) => s.focus)).toEqual(["Mon", "Wed", "Fri", "Sat", "Tue"]);
  });
});
