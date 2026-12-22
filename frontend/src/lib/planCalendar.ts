import type { TrainingPlan, TrainingPlanSession } from "../api/types";
import { addDays, parseDay, startOfDay, startOfWeek } from "./dates";

/** Calendar date of a session, or null when the plan or session is undated. */
export function sessionDate(
  plan: Pick<TrainingPlan, "start_date">,
  session: Pick<TrainingPlanSession, "week_number" | "day_of_week">,
): Date | null {
  const start = parseDay(plan.start_date);
  if (!start || session.day_of_week == null) return null;
  return addDays(startOfWeek(start), (session.week_number - 1) * 7 + session.day_of_week - 1);
}

export interface PlanPosition {
  week: number;
  totalWeeks: number;
  phase: "upcoming" | "active" | "finished" | "undated";
}

/** Where today falls in the plan. Undated plans use the first unfinished week. */
export function planPosition(plan: TrainingPlan, now = new Date()): PlanPosition {
  const totalWeeks = Math.max(1, ...plan.sessions.map((s) => s.week_number));
  const start = parseDay(plan.start_date);
  if (!start) {
    const open = plan.sessions
      .filter((s) => s.completed_activity_id == null)
      .map((s) => s.week_number);
    return { week: open.length ? Math.min(...open) : totalWeeks, totalWeeks, phase: "undated" };
  }
  const days = Math.round((startOfWeek(now).getTime() - startOfWeek(start).getTime()) / 86_400_000);
  const week = Math.round(days / 7) + 1;
  if (week < 1) return { week: 1, totalWeeks, phase: "upcoming" };
  if (week > totalWeeks) return { week: totalWeeks, totalWeeks, phase: "finished" };
  return { week, totalWeeks, phase: "active" };
}

/** First session still to run, today or later. */
export function nextSession(
  plan: TrainingPlan,
  now = new Date(),
): { session: TrainingPlanSession; date: Date } | null {
  const today = startOfDay(now);
  let best: { session: TrainingPlanSession; date: Date } | null = null;
  for (const session of plan.sessions) {
    if (session.completed_activity_id != null) continue;
    const date = sessionDate(plan, session);
    if (!date || date < today) continue;
    if (!best || date < best.date) best = { session, date };
  }
  return best;
}
