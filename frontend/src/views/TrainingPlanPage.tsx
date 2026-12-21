import { useCallback, useEffect, useMemo, useState } from "react";

import { api } from "../api/client";
import type { AiProposal, TrainingPlan } from "../api/types";
import { VolumeRamp } from "../components/VolumeRamp";
import { dayName, formatDate, formatDuration, formatKm } from "../lib/format";
import { sortPlanSessions } from "../lib/planSessions";

interface WeekAgg {
  week: number;
  focus: string[];
  plannedDistance: number;
  plannedDuration: number;
  zones: string[];
  completed: number;
  total: number;
}

const RACE_BLOCKS = [
  {
    id: "base",
    name: "Base",
    goal: "Aerobic volume and easy consistency",
    typical: "4–5 easy runs · one long run",
    zones: "Z2",
    race: "No tune-up race",
  },
  {
    id: "5k",
    name: "5K block",
    goal: "Speed endurance toward Sub-19",
    typical: "Intervals + tempo · long run held",
    zones: "Z3–Z5",
    race: "Optional 5K tune-up if scheduled",
  },
  {
    id: "10k",
    name: "10K block",
    goal: "Threshold work toward Sub-40",
    typical: "Cruise intervals · steady long run",
    zones: "Z3–Z4",
    race: "Optional 10K tune-up if scheduled",
  },
  {
    id: "half",
    name: "Half marathon block",
    goal: "Sustainable pace toward Sub-1:30",
    typical: "Progressions · long run with pace finish",
    zones: "Z2–Z3",
    race: "Goal half marathon",
  },
] as const;

const DIFF_FIELDS: Array<{ key: string; label: string }> = [
  { key: "planned_distance_m", label: "Distance" },
  { key: "planned_duration_s", label: "Duration" },
  { key: "focus", label: "Focus" },
  { key: "zones", label: "Zones" },
  { key: "notes", label: "Notes" },
  { key: "day_of_week", label: "Day" },
  { key: "target_pace_s_per_km", label: "Target pace" },
  { key: "scheduled_date", label: "Date" },
];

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

const FALLBACK_RAMP = [
  { week: 1, km: 12 },
  { week: 2, km: 18 },
  { week: 3, km: 21 },
  { week: 4, km: 24 },
  { week: 5, km: 14 },
];

function formatDiffValue(key: string, value: unknown): string {
  if (value == null || value === "") return "—";
  if (key === "planned_distance_m" && typeof value === "number") {
    return formatKm(value);
  }
  if (key === "planned_duration_s" && typeof value === "number") {
    return formatDuration(value);
  }
  if (key === "day_of_week" && typeof value === "number") {
    return dayName(value);
  }
  if (key === "target_pace_s_per_km" && typeof value === "number") {
    const mins = Math.floor(value / 60);
    const secs = Math.round(value % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}/km`;
  }
  return String(value);
}

function ProposalDiff({ proposal }: { proposal: AiProposal }) {
  if (!proposal.proposed_changes.length) {
    return <p className="muted">No session edits in this proposal.</p>;
  }
  return (
    <div className="proposal-diffs">
      {proposal.proposed_changes.map((change) => {
        const rows = DIFF_FIELDS.filter(({ key }) => {
          const before = change.before[key];
          const after = change.after[key];
          return before !== undefined || after !== undefined;
        });
        return (
          <div key={change.session_id} className="proposal-diff">
            <div className="kpi-label">Session {change.session_id}</div>
            {rows.length === 0 ? (
              <p className="muted">No field diffs.</p>
            ) : (
              <ul className="diff-list">
                {rows.map(({ key, label }) => (
                  <li key={key}>
                    <span className="diff-label">{label}</span>
                    <span className="metric diff-before">
                      {formatDiffValue(key, change.before[key])}
                    </span>
                    <span className="muted" aria-hidden="true">
                      →
                    </span>
                    <span className="metric diff-after">
                      {formatDiffValue(key, change.after[key])}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function TrainingPlanPage() {
  const [plans, setPlans] = useState<TrainingPlan[]>([]);
  const [proposals, setProposals] = useState<AiProposal[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [proposalError, setProposalError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [actingId, setActingId] = useState<number | null>(null);
  const [openIds, setOpenIds] = useState<Set<string>>(new Set(["base"]));

  const loadPlans = useCallback(async () => {
    const data = await api.listTrainingPlans();
    setPlans(data.items);
  }, []);

  const loadProposals = useCallback(async () => {
    const data = await api.listProposals();
    setProposals(data.items);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        await Promise.all([loadPlans(), loadProposals()]);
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
  }, [loadPlans, loadProposals]);

  const active = useMemo(
    () => plans.find((p) => p.status === "active") ?? plans[0] ?? null,
    [plans],
  );
  const weeks = useMemo(() => (active ? aggregateWeeks(active) : []), [active]);
  const currentWeek = weeks[0]?.week ?? 1;
  const ramp = useMemo(() => {
    if (!weeks.length) return FALLBACK_RAMP;
    return weeks.map((w) => ({
      week: w.week,
      km: w.plannedDistance / 1000 || FALLBACK_RAMP[(w.week - 1) % FALLBACK_RAMP.length]?.km || 12,
    }));
  }, [weeks]);

  const pending = useMemo(
    () => proposals.filter((p) => p.status === "pending"),
    [proposals],
  );
  const accepted = useMemo(
    () => proposals.filter((p) => p.status === "accepted"),
    [proposals],
  );

  function toggle(id: string) {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function onGenerate() {
    setGenerating(true);
    setProposalError(null);
    try {
      await api.generateProposals();
      await loadProposals();
    } catch (err) {
      setProposalError(err instanceof Error ? err.message : "Failed to generate proposals");
    } finally {
      setGenerating(false);
    }
  }

  async function onAccept(id: number) {
    setActingId(id);
    setProposalError(null);
    try {
      await api.acceptProposal(id);
      await Promise.all([loadProposals(), loadPlans()]);
    } catch (err) {
      setProposalError(err instanceof Error ? err.message : "Failed to accept proposal");
    } finally {
      setActingId(null);
    }
  }

  async function onReject(id: number) {
    setActingId(id);
    setProposalError(null);
    try {
      await api.rejectProposal(id);
      await loadProposals();
    } catch (err) {
      setProposalError(err instanceof Error ? err.message : "Failed to reject proposal");
    } finally {
      setActingId(null);
    }
  }

  async function onUndo(id: number) {
    setActingId(id);
    setProposalError(null);
    try {
      await api.undoProposal(id);
      await Promise.all([loadProposals(), loadPlans()]);
    } catch (err) {
      setProposalError(err instanceof Error ? err.message : "Failed to undo proposal");
    } finally {
      setActingId(null);
    }
  }

  return (
    <>
      <section className="hero hero-plan" aria-label="Training plan hero">
        <div className="hero-top">
          <div>
            <div className="display-metric">Week {currentWeek}</div>
            <p className="hero-sub">
              {active
                ? `of a ${Math.max(weeks.length, 5)}-week rebuild${active.name ? ` · ${active.name}` : ""}`
                : "of a five-week rebuild — seed a plan or import via JSON export tooling"}
            </p>
          </div>
        </div>
        <VolumeRamp
          weeks={ramp}
          currentWeek={currentWeek}
          ariaLabel="Five-week volume ramp"
        />
      </section>

      {loading ? <p className="muted">Loading…</p> : null}
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}

      <section className="section">
        <div className="section-title">
          <h2>The rebuild, week by week</h2>
          {active?.start_date ? (
            <p className="muted">
              {formatDate(active.start_date)} → {formatDate(active.end_date)}
            </p>
          ) : null}
        </div>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">Week</th>
                <th scope="col">Focus</th>
                <th scope="col">Planned vs completed</th>
                <th scope="col">Target zones</th>
              </tr>
            </thead>
            <tbody>
              {(weeks.length ? weeks : FALLBACK_RAMP.map((w) => ({
                week: w.week,
                focus: ["Aerobic rebuild"],
                plannedDistance: w.km * 1000,
                plannedDuration: w.km * 330,
                zones: ["Z2"],
                completed: 0,
                total: 3,
              }))).map((week) => {
                const pct = week.total ? week.completed / week.total : 0;
                return (
                  <tr key={week.week}>
                    <td className="metric">
                      {week.week}
                      {week.week === currentWeek ? <span className="now-pill">Now</span> : null}
                    </td>
                    <td>{week.focus[0] ?? "Aerobic rebuild"}</td>
                    <td>
                      <div className="metric">
                        {formatKm(week.plannedDistance)} · {week.completed}/{week.total}
                      </div>
                      <div className="progress-bar" style={{ marginTop: "0.35rem" }}>
                        <span
                          style={{
                            width: `${pct * 100}%`,
                            background: "var(--mark-strength)",
                          }}
                        />
                      </div>
                    </td>
                    <td>{[...new Set(week.zones)].join(", ") || "Z2"}</td>
                  </tr>
                );
              })}
              <tr>
                <td>
                  <strong>Total</strong>
                </td>
                <td className="muted">Rebuild block</td>
                <td className="metric">
                  {formatKm(weeks.reduce((s, w) => s + w.plannedDistance, 0) || 89000)}
                </td>
                <td className="muted">—</td>
              </tr>
            </tbody>
          </table>
        </div>

        {active && active.sessions.length > 0 ? (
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
                {sortPlanSessions(active.sessions).map((session) => (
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
        ) : null}
      </section>

      <section className="section" aria-label="Coaching proposals">
        <div className="section-title">
          <div>
            <h2>Coaching proposals</h2>
            <p className="muted">Review before apply — nothing changes until you accept</p>
          </div>
          <button
            type="button"
            className="pill-btn pill-btn-primary"
            onClick={() => void onGenerate()}
            disabled={generating || actingId != null}
          >
            {generating ? "Checking…" : "Check for suggestions"}
          </button>
        </div>

        {proposalError ? (
          <p className="error-text" role="alert">
            {proposalError}
          </p>
        ) : null}

        {pending.length === 0 ? (
          <p className="muted">No pending proposals. Run a check when you want fresh signals.</p>
        ) : (
          <div className="stack proposal-list">
            {pending.map((proposal) => (
              <article key={proposal.id} className="proposal-row">
                <div className="row-between">
                  <div>
                    <h3 className="proposal-title">{proposal.title}</h3>
                    <p className="muted">{proposal.reason}</p>
                  </div>
                  <span className="status-pill" data-state="pending">
                    Pending
                  </span>
                </div>
                <div className="pill-row" aria-label="Evidence">
                  {proposal.evidence.map((item, idx) => (
                    <span key={`${proposal.id}-ev-${idx}`} className="pill evidence-pill">
                      {item.label}
                      {item.value != null ? (
                        <span className="metric"> · {String(item.value)}</span>
                      ) : null}
                    </span>
                  ))}
                </div>
                <ProposalDiff proposal={proposal} />
                <div className="pill-row">
                  <button
                    type="button"
                    className="pill-btn pill-btn-primary"
                    disabled={actingId != null}
                    onClick={() => void onAccept(proposal.id)}
                  >
                    {actingId === proposal.id ? "Working…" : "Accept"}
                  </button>
                  <button
                    type="button"
                    className="pill-btn"
                    disabled={actingId != null}
                    onClick={() => void onReject(proposal.id)}
                  >
                    Reject
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}

        {accepted.length > 0 ? (
          <div className="stack">
            <div className="section-title">
              <h3>Recently accepted</h3>
            </div>
            {accepted.map((proposal) => (
              <div key={proposal.id} className="proposal-row proposal-row-accepted">
                <div className="row-between">
                  <div>
                    <div className="proposal-title">{proposal.title}</div>
                    <p className="muted">
                      Accepted
                      {proposal.reviewed_at
                        ? ` · ${formatDate(proposal.reviewed_at.slice(0, 10))}`
                        : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="pill-btn"
                    disabled={actingId != null}
                    onClick={() => void onUndo(proposal.id)}
                  >
                    {actingId === proposal.id ? "Working…" : "Undo"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </section>

      <section className="section accordion">
        <div className="section-title">
          <h2>Then three races in 2027</h2>
          <p className="muted">Expandable build blocks</p>
        </div>
        <div className="stack">
          {RACE_BLOCKS.map((block) => {
            const open = openIds.has(block.id);
            return (
              <div key={block.id} className="panel stack">
                <button
                  type="button"
                  className="btn btn-ghost row-between"
                  aria-expanded={open}
                  onClick={() => toggle(block.id)}
                >
                  <span>{block.name}</span>
                  <span className="muted">{open ? "Hide" : "Show"}</span>
                </button>
                {open ? (
                  <div className="stack">
                    <div
                      className="progress-bar"
                      aria-hidden="true"
                      style={{ height: "0.7rem" }}
                    >
                      <span
                        style={{
                          width:
                            block.id === "base"
                              ? "25%"
                              : block.id === "5k"
                                ? "45%"
                                : block.id === "10k"
                                  ? "65%"
                                  : "90%",
                          background: "var(--mark-cycle)",
                        }}
                      />
                    </div>
                    <div className="grid-2">
                      <div>
                        <div className="kpi-label">Goal</div>
                        <p>{block.goal}</p>
                      </div>
                      <div>
                        <div className="kpi-label">Typical week</div>
                        <p>{block.typical}</p>
                      </div>
                      <div>
                        <div className="kpi-label">Target zones</div>
                        <p>{block.zones}</p>
                      </div>
                      <div>
                        <div className="kpi-label">Race details</div>
                        <p>{block.race}</p>
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
