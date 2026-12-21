import { useEffect, useMemo, useState } from "react";

import { api } from "../api/client";
import type { TrainingPlan } from "../api/types";
import { dayName, formatDate, formatDuration, formatKm } from "../lib/format";

interface WeekAgg {
  week: number;
  focus: string[];
  plannedDistance: number;
  plannedDuration: number;
  zones: string[];
  completed: number;
  total: number;
}

function aggregateWeeks(plan: TrainingPlan): WeekAgg[] {
  const map = new Map<number, WeekAgg>();
  for (const session of plan.sessions) {
    const existing = map.get(session.week_number) ?? {
      week: session.week_number,
      focus: [],
      plannedDistance: 0,
      plannedDuration: 0,
      zones: [],
      completed: 0,
      total: 0,
    };
    existing.total += 1;
    if (session.completed_activity_id) existing.completed += 1;
    if (session.focus) existing.focus.push(session.focus);
    if (session.zones) existing.zones.push(session.zones);
    existing.plannedDistance += session.planned_distance_m ?? 0;
    existing.plannedDuration += session.planned_duration_s ?? 0;
    map.set(session.week_number, existing);
  }
  return [...map.values()].sort((a, b) => a.week - b.week);
}

export function TrainingPlanPage() {
  const [plans, setPlans] = useState<TrainingPlan[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [openIds, setOpenIds] = useState<Set<number>>(new Set());

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await api.listTrainingPlans();
        if (cancelled) return;
        setPlans(data.items);
        const active = data.items.find((p) => p.status === "active");
        if (active) setOpenIds(new Set([active.id]));
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load plans");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const active = useMemo(
    () => plans.find((p) => p.status === "active") ?? plans[0] ?? null,
    [plans],
  );
  const others = useMemo(
    () => plans.filter((p) => !active || p.id !== active.id),
    [plans, active],
  );

  function toggle(id: number) {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Training Plan</h1>
          <p>Active rebuild weeks above collapsible future blocks.</p>
        </div>
      </header>

      {loading ? <p className="muted">Loading…</p> : null}
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}

      {!loading && plans.length === 0 ? (
        <div className="panel">
          <p className="muted">
            No training plans in the database yet. Plans can be seeded via export/import or
            created in a follow-up PR.
          </p>
        </div>
      ) : null}

      {active ? (
        <section className="section" aria-label="Active plan">
          <div className="section-title">
            <div>
              <h2>{active.name}</h2>
              <p>
                {active.status}
                {active.start_date || active.end_date
                  ? ` · ${formatDate(active.start_date)} → ${formatDate(active.end_date)}`
                  : ""}
              </p>
            </div>
          </div>
          {active.description ? <p className="muted">{active.description}</p> : null}

          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Week</th>
                  <th scope="col">Focus</th>
                  <th scope="col">Planned vs completed</th>
                  <th scope="col">Zones</th>
                </tr>
              </thead>
              <tbody>
                {aggregateWeeks(active).map((week) => (
                  <tr key={week.week}>
                    <td className="metric">{week.week}</td>
                    <td>{week.focus[0] ?? "—"}</td>
                    <td className="metric">
                      {formatKm(week.plannedDistance)} / {week.completed}/{week.total} sessions
                      <div className="muted" style={{ fontSize: "0.8125rem" }}>
                        {formatDuration(week.plannedDuration)} planned
                      </div>
                    </td>
                    <td>{[...new Set(week.zones)].join(", ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Week</th>
                  <th scope="col">Day</th>
                  <th scope="col">Focus</th>
                  <th scope="col">Distance</th>
                  <th scope="col">Duration</th>
                  <th scope="col">Zones</th>
                  <th scope="col">Done</th>
                </tr>
              </thead>
              <tbody>
                {active.sessions.map((session) => (
                  <tr key={session.id}>
                    <td className="metric">{session.week_number}</td>
                    <td>{dayName(session.day_of_week)}</td>
                    <td>{session.focus ?? "—"}</td>
                    <td className="metric">{formatKm(session.planned_distance_m)}</td>
                    <td className="metric">{formatDuration(session.planned_duration_s)}</td>
                    <td>{session.zones ?? "—"}</td>
                    <td>{session.completed_activity_id ? "Yes" : "No"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {others.length > 0 ? (
        <section className="section" aria-label="Other plans">
          <div className="section-title">
            <h2>Build blocks</h2>
            <p>Collapsible archived / upcoming plans</p>
          </div>
          <div className="stack">
            {others.map((plan) => {
              const open = openIds.has(plan.id);
              return (
                <div key={plan.id} className="panel stack">
                  <button
                    type="button"
                    className="btn btn-ghost row-between"
                    aria-expanded={open}
                    onClick={() => toggle(plan.id)}
                  >
                    <span>
                      {plan.name}
                      <span className="muted" style={{ marginLeft: "0.75rem" }}>
                        {plan.status}
                      </span>
                    </span>
                    <span className="muted">{open ? "Hide" : "Show"}</span>
                  </button>
                  {open ? (
                    <div className="table-wrap">
                      <table className="data">
                        <thead>
                          <tr>
                            <th scope="col">Week</th>
                            <th scope="col">Focus</th>
                            <th scope="col">Distance</th>
                            <th scope="col">Zones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {plan.sessions.map((session) => (
                            <tr key={session.id}>
                              <td className="metric">{session.week_number}</td>
                              <td>{session.focus ?? "—"}</td>
                              <td className="metric">{formatKm(session.planned_distance_m)}</td>
                              <td>{session.zones ?? "—"}</td>
                            </tr>
                          ))}
                          {plan.sessions.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="muted">
                                No sessions
                              </td>
                            </tr>
                          ) : null}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </>
  );
}
