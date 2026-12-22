import { describe, expect, it } from "vitest";

import type { TrainingPlan, TrainingPlanSession } from "../api/types";
import { dayKey } from "./dates";
import { nextSession, planPosition, sessionDate } from "./planCalendar";

function session(week: number, day: number | null, done: number | null = null): TrainingPlanSession {
  return {
    id: week * 10 + (day ?? 0),
    week_number: week,
    day_of_week: day,
    focus: "Easy",
    planned_distance_m: 5000,
    planned_duration_s: null,
    zones: "Z2",
    notes: null,
    completed_activity_id: done,
    created_at: "2026-12-01T00:00:00Z",
  };
}

const plan: TrainingPlan = {
  id: 1,
  name: "Rebuild",
  description: null,
  start_date: "2026-12-08", // a Tuesday: week 1 is still Mon 7 – Sun 13
  end_date: null,
  status: "active",
  created_at: "",
  updated_at: "",
  sessions: [session(1, 2, 5), session(2, 7), session(3, 1, 6), session(3, 3), session(4, null)],
};

describe("plan calendar", () => {
  it("dates sessions from the plan's first week", () => {
    expect(dayKey(sessionDate(plan, session(1, 2))!)).toBe("2026-12-08");
    expect(dayKey(sessionDate(plan, session(3, 3))!)).toBe("2026-12-23");
    expect(sessionDate(plan, session(4, null))).toBeNull();
  });

  it("knows the current week, and when a plan has not started or is over", () => {
    expect(planPosition(plan, new Date(2026, 11, 21, 9))).toMatchObject({ week: 3, phase: "active" });
    expect(planPosition(plan, new Date(2026, 11, 1))).toMatchObject({ week: 1, phase: "upcoming" });
    expect(planPosition(plan, new Date(2027, 1, 1))).toMatchObject({ week: 4, phase: "finished" });
    expect(planPosition({ ...plan, start_date: null })).toMatchObject({ week: 2, phase: "undated" });
  });

  it("finds the next open session, skipping missed and finished ones", () => {
    const next = nextSession(plan, new Date(2026, 11, 21, 20));
    expect(next && dayKey(next.date)).toBe("2026-12-23");
  });
});
