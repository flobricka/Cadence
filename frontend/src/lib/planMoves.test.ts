import { describe, expect, it } from "vitest";

import type { TrainingPlan, TrainingPlanSession } from "../api/types";
import { hardPairs, isHard, isStaleOnGarmin, moveSession, newHardPairs, nextSpot, pendingMoves, whyNot } from "./planMoves";

// A Wednesday in week 2 of a plan that starts on a Monday.
const NOW = new Date(2026, 11, 23, 9);

const session = (id: number, week: number, day: number | null, more: Partial<TrainingPlanSession> = {}): TrainingPlanSession => ({
  id,
  week_number: week,
  day_of_week: day,
  focus: "Easy",
  planned_distance_m: 5000,
  planned_duration_s: null,
  zones: "Z2",
  notes: null,
  completed_activity_id: null,
  created_at: "2026-12-01T00:00:00Z",
  ...more,
});

const plan = (sessions: TrainingPlanSession[]): TrainingPlan => ({
  id: 1,
  name: "Plan",
  description: null,
  start_date: "2026-12-14",
  end_date: null,
  status: "active",
  created_at: "",
  updated_at: "",
  sessions,
});

const spots = (sessions: TrainingPlanSession[]) => sessions.map((s) => [s.id, s.week_number, s.day_of_week]);

describe("moving sessions", () => {
  const base = plan([
    session(1, 1, 6),
    session(2, 2, 1, { completed_activity_id: 9 }),
    session(3, 2, 5),
    session(4, 2, 7, { focus: "Long run" }),
    session(5, 3, 1, { focus: "Hills, 6 × 60 s", zones: "Z4" }),
  ]);

  it("refuses finished sessions, past days, days already run and days outside the plan", () => {
    expect(whyNot(base, 2, { week: 2, day: 6 }, NOW)).toMatch(/Finished/);
    expect(whyNot(base, 3, { week: 2, day: 2 }, NOW)).toMatch(/passed/);
    expect(whyNot(base, 3, { week: 4, day: 1 }, NOW)).toMatch(/outside/);
    const ranToday = plan([...base.sessions, session(6, 2, 3, { completed_activity_id: 10 })]);
    expect(whyNot(ranToday, 3, { week: 2, day: 3 }, NOW)).toMatch(/already ran/);
    expect(whyNot(base, 3, { week: 2, day: 3 }, NOW)).toBeNull();
  });

  it("swaps with whatever is on that day", () => {
    expect(spots(moveSession(base, 3, { week: 2, day: 7 }, NOW))).toEqual([
      [1, 1, 6], [2, 2, 1], [3, 2, 7], [4, 2, 5], [5, 3, 1],
    ]);
  });

  it("never sends a session back to a day that has passed", () => {
    const after = moveSession(base, 1, { week: 2, day: 5 }, NOW);
    expect(spots(after).slice(0, 3)).toEqual([[1, 2, 5], [2, 2, 1], [3, 2, 5]]);
  });

  it("reports only real changes to the server", () => {
    const there = moveSession(base, 3, { week: 2, day: 6 }, NOW);
    expect(pendingMoves(base.sessions, there)).toEqual([{ session_id: 3, week_number: 2, day_of_week: 6 }]);
    const back = moveSession({ ...base, sessions: there }, 3, { week: 2, day: 5 }, NOW);
    expect(pendingMoves(base.sessions, back)).toEqual([]);
  });

  it("steps over days a session cannot take", () => {
    expect(nextSpot(base, 3, -1, NOW)).toEqual({ week: 2, day: 4 });
    expect(nextSpot(base, 1, -1, NOW)).toBeNull();
    expect(nextSpot(base, 1, 1, NOW)).toEqual({ week: 2, day: 3 });
    expect(nextSpot(base, 4, 1, NOW)).toEqual({ week: 3, day: 1 });
  });

  it("warns about hard days back to back, but only new ones", () => {
    expect(isHard(session(1, 1, 1, { zones: "Z2–Z3" }))).toBe(false);
    expect(isHard(session(1, 1, 1, { zones: "Z3–Z4" }))).toBe(true);
    // Sunday's long run and Monday's hills were planned that way.
    expect(hardPairs(base.sessions)).toHaveLength(1);
    expect(newHardPairs(base.sessions, base.sessions)).toEqual([]);
    const moved = moveSession(base, 5, { week: 2, day: 6 }, NOW);
    expect(newHardPairs(base.sessions, moved)).toEqual([]);
    const tempo = plan([...base.sessions, session(6, 3, 4, { focus: "Tempo" })]);
    const close = moveSession(tempo, 6, { week: 3, day: 2 }, NOW);
    expect(newHardPairs(tempo.sessions, close).map((p) => p.map((s) => s.id))).toEqual([[5, 6]]);
  });

  it("notices when Garmin still has the old day", () => {
    const sent = { garmin_pushed_at: "2026-12-20T08:00:00Z", garmin_scheduled_date: "2026-12-25" };
    expect(isStaleOnGarmin(base, session(3, 2, 5, sent))).toBe(false);
    expect(isStaleOnGarmin(base, session(3, 2, 6, sent))).toBe(true);
    expect(isStaleOnGarmin(base, session(3, 2, 6))).toBe(false);
  });
});
