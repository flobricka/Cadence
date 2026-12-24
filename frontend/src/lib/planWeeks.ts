import type { TrainingPlan, TrainingPlanSession } from "../api/types";
import { sortPlanSessions } from "./planSessions";

export interface Week {
  number: number;
  planned: number;
  completed: number;
  sessions: TrainingPlanSession[];
}

/** Weeks in order. `keep` lists weeks to show even when nothing is planned in them. */
export function groupWeeks(plan: TrainingPlan, keep: number[] = []): Week[] {
  const weeks = new Map<number, Week>();
  const weekOf = (number: number) => {
    const week = weeks.get(number) ?? { number, planned: 0, completed: 0, sessions: [] };
    weeks.set(number, week);
    return week;
  };
  keep.forEach(weekOf);
  for (const s of sortPlanSessions(plan.sessions)) {
    const week = weekOf(s.week_number);
    week.sessions.push(s);
    week.planned += s.planned_distance_m ?? 0;
    if (s.completed_activity_id != null) week.completed += s.planned_distance_m ?? 0;
  }
  return [...weeks.values()].sort((a, b) => a.number - b.number);
}
