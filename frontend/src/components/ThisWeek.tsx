import { Link } from "react-router-dom";

import type { ActivitySummary, TrainingPlan } from "../api/types";
import { addDays, dayKey, isSameDay, relativeDay, startOfWeek } from "../lib/dates";
import { dayName, distanceNumber, formatDistance, isRun } from "../lib/format";
import { currentUnit } from "../lib/units";
import { nextSession, sessionDate } from "../lib/planCalendar";

interface ThisWeekProps {
  activities: ActivitySummary[];
  plan: TrainingPlan | null;
}

export function ThisWeek({ activities, plan }: ThisWeekProps) {
  const now = new Date();
  const monday = startOfWeek(now);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    const done = activities.filter((a) => isSameDay(new Date(a.start_time), date));
    const planned = (plan?.sessions ?? []).filter((s) => {
      const when = plan ? sessionDate(plan, s) : null;
      return when != null && isSameDay(when, date);
    });
    const doneKm = done.reduce((s, a) => s + (a.distance_m ?? 0), 0) / 1000;
    const plannedKm = planned.reduce((s, p) => s + (p.planned_distance_m ?? 0), 0) / 1000;
    const open = planned.some((p) => p.completed_activity_id == null) && done.length === 0;
    return { date, done, planned, doneKm, plannedKm, open };
  });

  const total = days.reduce((s, d) => s + d.doneKm, 0);
  const today = dayKey(now);
  const left = days
    .filter((d) => d.open && dayKey(d.date) >= today)
    .reduce((s, d) => s + d.plannedKm, 0);
  const max = Math.max(5, ...days.flatMap((d) => [d.doneKm, d.plannedKm]));
  const next = plan ? nextSession(plan, now) : null;

  return (
    <div>
      <div className="band-head">
        <div>
          <h2>
            {total > 0 ? `${formatDistance(total * 1000)} this week` : "Nothing yet this week"}
            {left > 0 ? `, ${formatDistance(left * 1000)} to go` : ""}
          </h2>
        </div>
      </div>
      <div className="week">
        {days.map((d) => {
          const first = d.done[0];
          const isToday = dayKey(d.date) === today;
          const name = dayName(((d.date.getDay() + 6) % 7) + 1);
          return (
            <div className="week-day" key={name} data-today={isToday}>
              <span>
                {name}
                <span className="sr-only">{isToday ? ", today" : ""}</span>
              </span>
              <div className="week-slot">
                {d.open && d.plannedKm > 0 ? (
                  <div
                    className="week-bar"
                    data-kind="planned"
                    title={d.planned.map((p) => p.focus).join(", ")}
                    style={{ height: `${(d.plannedKm / max) * 82}%` }}
                  >
                    <b className="soft">
                      {distanceNumber(d.plannedKm * 1000, 0)}
                      <span className="sr-only"> {currentUnit()} planned</span>
                    </b>
                  </div>
                ) : null}
                {first ? (
                  <Link
                    className="week-bar"
                    data-kind={d.done.some((a) => isRun(a.sport)) ? "ran" : "other"}
                    to={`/activities/${first.id}`}
                    title={d.done.map((a) => a.title).join(", ")}
                    style={{ height: d.doneKm > 0 ? `${(d.doneKm / max) * 82}%` : "8px" }}
                  >
                    <b className="num">
                      {d.doneKm > 0 ? distanceNumber(d.doneKm * 1000) : ""}
                      <span className="sr-only">
                        {d.doneKm > 0 ? ` ${currentUnit()}, ` : ""}
                        {first.title}
                      </span>
                    </b>
                  </Link>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
      <div className="next-up">
        {next ? (
          <p>
            <strong>Next: {next.session.focus ?? "session"}</strong>, {relativeDay(next.date, now)},{" "}
            {formatDistance(next.session.planned_distance_m)}
            {next.session.zones ? ` in ${next.session.zones}` : ""}
          </p>
        ) : (
          <p className="soft">{plan ? "No sessions left on the plan." : "No active plan."}</p>
        )}
        <Link to="/plan">See the plan</Link>
      </div>
    </div>
  );
}
