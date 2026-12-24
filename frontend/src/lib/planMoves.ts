import type { SessionMove, TrainingPlan, TrainingPlanSession } from "../api/types";
import { dayKey } from "./dates";
import { sessionDate } from "./planCalendar";

export interface Spot {
  week: number;
  /** 1 is Monday, 7 is Sunday. */
  day: number;
}

const HARD = /interval|tempo|threshold|hill|fartlek|speed|track|race|time trial|check-in|vo2|long run/i;

/** Sessions that need an easy day after them: Z4 and up, workouts, and the long run. */
export function isHard(s: Pick<TrainingPlanSession, "focus" | "zones">): boolean {
  return /Z[45]/i.test(s.zones ?? "") || HARD.test(s.focus ?? "");
}

const isDone = (s: TrainingPlanSession) => s.completed_activity_id != null;
const dayNumber = (s: Pick<TrainingPlanSession, "week_number" | "day_of_week">) =>
  s.day_of_week == null ? null : (s.week_number - 1) * 7 + s.day_of_week;

function isPast(plan: Pick<TrainingPlan, "start_date">, spot: Spot, now: Date): boolean {
  const date = sessionDate(plan, { week_number: spot.week, day_of_week: spot.day });
  return date != null && dayKey(date) < dayKey(now);
}

/** Why a session cannot go to a day, or null when it can. */
export function whyNot(plan: TrainingPlan, id: number, to: Spot, now = new Date()): string | null {
  const session = plan.sessions.find((s) => s.id === id);
  const lastWeek = Math.max(1, ...plan.sessions.map((s) => s.week_number));
  if (!session || isDone(session)) return "Finished sessions stay where they are.";
  if (to.week < 1 || to.week > lastWeek || to.day < 1 || to.day > 7) return "That day is outside the plan.";
  if (isPast(plan, to, now)) return "That day has passed.";
  if (plan.sessions.some((s) => s.week_number === to.week && s.day_of_week === to.day && isDone(s))) {
    return "You already ran that day.";
  }
  return null;
}

/**
 * The sessions with one of them moved. Whatever was planned on that day takes
 * its old place, unless that place is in the past or had no day: then both
 * share the new day.
 */
export function moveSession(plan: TrainingPlan, id: number, to: Spot, now = new Date()): TrainingPlanSession[] {
  const moving = plan.sessions.find((s) => s.id === id);
  if (!moving || whyNot(plan, id, to, now)) return plan.sessions;
  if (moving.week_number === to.week && moving.day_of_week === to.day) return plan.sessions;
  const from = moving.day_of_week == null ? null : { week: moving.week_number, day: moving.day_of_week };
  const swap = from != null && !isPast(plan, from, now);
  return plan.sessions.map((s) => {
    if (s.id === id) return { ...s, week_number: to.week, day_of_week: to.day };
    if (swap && s.week_number === to.week && s.day_of_week === to.day) {
      return { ...s, week_number: from.week, day_of_week: from.day };
    }
    return s;
  });
}

/** The next free day before (-1) or after (+1) a session, skipping days it cannot take. */
export function nextSpot(plan: TrainingPlan, id: number, direction: -1 | 1, now = new Date()): Spot | null {
  const s = plan.sessions.find((x) => x.id === id);
  if (!s) return null;
  const lastWeek = Math.max(1, ...plan.sessions.map((x) => x.week_number));
  const from = dayNumber(s) ?? (s.week_number - 1) * 7 + (direction > 0 ? 0 : 8);
  for (let n = from + direction; n >= 1 && n <= lastWeek * 7; n += direction) {
    const spot = { week: Math.ceil(n / 7), day: ((n - 1) % 7) + 1 };
    if (!whyNot(plan, id, spot, now)) return spot;
  }
  return null;
}

/** What to send to the server: only sessions that ended up somewhere else. */
export function pendingMoves(before: TrainingPlanSession[], after: TrainingPlanSession[]): SessionMove[] {
  const old = new Map(before.map((s) => [s.id, s]));
  return after.flatMap((s) => {
    const was = old.get(s.id);
    if (!was || s.day_of_week == null) return [];
    if (was.week_number === s.week_number && was.day_of_week === s.day_of_week) return [];
    return [{ session_id: s.id, week_number: s.week_number, day_of_week: s.day_of_week }];
  });
}

export type HardPair = [TrainingPlanSession, TrainingPlanSession];

/** Hard sessions on the same or the next day, still to be run. */
export function hardPairs(sessions: TrainingPlanSession[]): HardPair[] {
  const hard = sessions
    .filter((s) => s.day_of_week != null && isHard(s))
    .sort((a, b) => dayNumber(a)! - dayNumber(b)! || a.id - b.id);
  return hard.slice(1).flatMap((s, i): HardPair[] => {
    const before = hard[i]!;
    if (isDone(before) && isDone(s)) return [];
    return dayNumber(s)! - dayNumber(before)! <= 1 ? [[before, s]] : [];
  });
}

/** Pairs that the moves created; a plan that came with some is not nagged about them. */
export function newHardPairs(before: TrainingPlanSession[], after: TrainingPlanSession[]): HardPair[] {
  const key = (p: HardPair) => [p[0].id, p[1].id].sort((a, b) => a - b).join("-");
  const known = new Set(hardPairs(before).map(key));
  return hardPairs(after).filter((p) => !known.has(key(p)));
}

/** True when Garmin still has the workout on another day than the plan does. */
export function isStaleOnGarmin(plan: Pick<TrainingPlan, "start_date">, s: TrainingPlanSession): boolean {
  if (isDone(s) || !s.garmin_pushed_at || !s.garmin_scheduled_date) return false;
  const date = sessionDate(plan, s);
  return date != null && dayKey(date) !== s.garmin_scheduled_date.slice(0, 10);
}
