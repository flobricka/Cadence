import type { TrainingPlanSession } from "../api/types";

/** Mon→Sun within each week; null weekdays last. */
export function sortPlanSessions(sessions: TrainingPlanSession[]): TrainingPlanSession[] {
  return [...sessions].sort((a, b) => {
    if (a.week_number !== b.week_number) return a.week_number - b.week_number;
    const dayA = a.day_of_week == null ? 99 : a.day_of_week;
    const dayB = b.day_of_week == null ? 99 : b.day_of_week;
    if (dayA !== dayB) return dayA - dayB;
    return a.id - b.id;
  });
}
