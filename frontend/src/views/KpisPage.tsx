import { useCallback, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import type { Effort, RaceLabel } from "../api/types";
import { Choice } from "../components/Choice";
import { Problem, Skeleton, Toast, type ToastMessage } from "../components/Feedback";
import { GoalEditor, type Goals } from "../components/GoalEditor";
import { RaceLanes } from "../components/RaceLanes";
import { PlayIcon } from "../layout/icons";
import { formatClimb, formatDate, formatDay, formatDistance, formatDuration, formatPace } from "../lib/format";
import { paceBand } from "../lib/raceLanes";
import { goalYears, RACES, raceFor } from "../lib/races";
import { useSettings } from "../lib/settings";
import { currentUnit, paceInUnit } from "../lib/units";
import { useLoad } from "../lib/useLoad";

const loadPRs = () => api.getPRs();

function headline(efforts: Effort[]): string {
  const open = efforts.filter((e) => e.pace_gap_s_per_km != null);
  if (!open.length) return "No race times yet";
  const furthest = open.reduce((a, b) =>
    (a.pace_gap_s_per_km ?? 0) >= (b.pace_gap_s_per_km ?? 0) ? a : b,
  );
  if ((furthest.pace_gap_s_per_km ?? 0) <= 0) return "Every goal is beaten";
  const name = furthest.label === "Half Marathon" ? "half" : furthest.label;
  return `The ${name} is furthest from the line`;
}

export function KpisPage() {
  const { data: report, error, reload } = useLoad(loadPRs, "Could not load your race times.");
  const [runId, setRunId] = useState(0);
  const [picked, setPicked] = useState<RaceLabel>("Half Marathon");
  const { save } = useSettings();
  const [draft, setDraft] = useState<Goals | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const closeToast = useCallback(() => setToast(null), []);

  /** The goals as saved, read from the same report the lanes use. */
  const saved = useMemo(() => {
    const goals = {} as Goals;
    for (const { label } of RACES) {
      const e = report?.efforts.find((x) => x.label === label);
      goals[label] = { target_time_s: Math.round(e?.target_time_s ?? 0), race_date: e?.race_date ?? null };
    }
    return goals;
  }, [report]);

  const efforts = useMemo(
    () =>
      (report?.efforts ?? []).map((e) => {
        const metres = raceFor(e.label)?.metres ?? e.distance_m;
        const goal = draft?.[e.label as RaceLabel];
        if (!goal || !metres) return { ...e, distance_m: metres };
        return {
          ...e,
          distance_m: metres,
          target_time_s: goal.target_time_s,
          race_date: goal.race_date,
          time_gap_s: e.best_time_s == null ? null : e.best_time_s - goal.target_time_s,
          pace_gap_s_per_km:
            e.best_pace_s_per_km == null ? null : e.best_pace_s_per_km - goal.target_time_s / (metres / 1000),
        };
      }),
    [report, draft],
  );
  const years = goalYears(efforts.map((e) => ({ race_date: e.race_date ?? null })));

  async function saveGoals() {
    if (!draft) return;
    setSaving(true);
    try {
      await save({ goals: draft });
      setDraft(null);
      reload();
      setToast({ text: "Goals saved.", tone: "good" });
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : "Could not save your goals.", tone: "bad" });
    } finally {
      setSaving(false);
    }
  }
  const chosen = efforts.find((e) => e.label === picked) ?? efforts[0];
  const band =
    chosen?.distance_m && chosen.target_time_s
      ? paceBand(chosen.distance_m, chosen.target_time_s)
      : [];

  return (
    <>
      <section className="field" aria-label="Race goals">
        <div className="wrap lanes-head">
          <div>
            <h1>{report ? headline(efforts) : "Race goals"}</h1>
            <p className="lede">
              Your best times against your {years ? `${years} ` : ""}goals, both at even pace. This is where you are when
              the goal crosses the line.
            </p>
          </div>
          <div className="btn-row">
            {draft ? null : (
              <button type="button" className="btn" disabled={!efforts.length} onClick={() => setDraft(saved)}>
                Change goals
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={!efforts.length}
              onClick={() => setRunId((n) => n + 1)}
            >
              <PlayIcon />
              Run the finish
            </button>
          </div>
        </div>
        {draft ? (
          <div className="wrap">
            <GoalEditor
              race={picked}
              onRace={setPicked}
              goals={draft}
              efforts={efforts}
              saving={saving}
              onChange={(race, goal) => setDraft({ ...draft, [race]: goal })}
              onSave={() => void saveGoals()}
              onCancel={() => setDraft(null)}
            />
          </div>
        ) : null}
        {efforts.length ? (
          <RaceLanes efforts={efforts} runId={runId} />
        ) : !error ? (
          <div className="lanes" style={{ height: 412 }} aria-busy="true" aria-label="Loading race lanes">
            <Skeleton shape="block" height="100%" />
          </div>
        ) : null}
      </section>

      <div className="wrap">
        {error ? <Problem message={error} onRetry={reload} /> : null}
        {!report && !error ? (
          <section className="band" aria-busy="true" aria-label="Loading race goals">
            <Skeleton shape="text" height="1.75rem" width="40%" />
            <Skeleton shape="block" height={220} style={{ marginTop: 20 }} />
          </section>
        ) : null}
        {report ? (
          <>
            <section className="band split">
              <div>
                <h2>Best times and goals</h2>
                <div className="scroll" style={{ marginTop: 20 }}>
                  <table className="data">
                    <thead>
                      <tr>
                        <th scope="col">Race</th>
                        <th scope="col">Best</th>
                        <th scope="col">Goal</th>
                        <th scope="col" className="right">
                          To find
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {efforts.map((e) => (
                        <tr key={e.label}>
                          <th scope="row">{e.label === "Half Marathon" ? "Half" : e.label}</th>
                          <td>
                            {e.best_time_s != null && e.activity_id ? (
                              <Link to={`/activities/${e.activity_id}`}>
                                <strong>{formatDuration(e.best_time_s)}</strong>
                              </Link>
                            ) : (
                              "No time yet"
                            )}
                            <div className="soft small">
                              {e.best_time_s != null ? formatPace(e.best_pace_s_per_km) : ""}
                              {e.achieved_at ? (
                                <span className="hide-s">, {formatDate(e.achieved_at)}</span>
                              ) : null}
                            </div>
                          </td>
                          <td>
                            <strong>{formatDuration(e.target_time_s)}</strong>
                            <div className="soft small">
                              {e.target_time_s && e.distance_m
                                ? formatPace(e.target_time_s / (e.distance_m / 1000))
                                : ""}
                              {e.race_date ? <span className="hide-s">, {formatDay(e.race_date)}</span> : null}
                            </div>
                          </td>
                          <td className="right">
                            <strong>
                              {e.time_gap_s == null
                                ? "—"
                                : e.time_gap_s <= 0
                                  ? "Beaten"
                                  : formatDuration(e.time_gap_s)}
                            </strong>
                            <div className="soft small">
                              {e.pace_gap_s_per_km != null && e.pace_gap_s_per_km > 0
                                ? `${Math.round(paceInUnit(e.pace_gap_s_per_km))} s per ${currentUnit()}`
                                : ""}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="records">
                  <div className="record">
                    <strong>Longest activity</strong>
                    <p className="big" style={{ margin: "8px 0" }}>
                      {formatDistance(report.longest_run.distance_m)}
                    </p>
                    <p className="soft num">
                      {report.longest_run.best_time_s != null
                        ? `${formatDuration(report.longest_run.best_time_s)}, ${formatDate(report.longest_run.achieved_at)}`
                        : "Nothing recorded yet"}
                    </p>
                    {report.longest_run.activity_id ? (
                      <Link to={`/activities/${report.longest_run.activity_id}`}>Open activity</Link>
                    ) : null}
                  </div>
                  <div className="record">
                    <strong>Biggest climb</strong>
                    <p className="big" style={{ margin: "8px 0" }}>
                      {/* The API carries the climb in metres in best_time_s. */}
                      {formatClimb(report.biggest_climb.best_time_s)}
                    </p>
                    <p className="soft num">
                      {report.biggest_climb.distance_m != null
                        ? `over ${formatDistance(report.biggest_climb.distance_m)}, ${formatDate(report.biggest_climb.achieved_at)}`
                        : "Nothing recorded yet"}
                    </p>
                    {report.biggest_climb.activity_id ? (
                      <Link to={`/activities/${report.biggest_climb.activity_id}`}>Open activity</Link>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="band-card">
                <h2>Pace band</h2>
                <p style={{ margin: "8px 0 16px" }}>
                  When to pass each {currentUnit() === "km" ? "kilometre" : "mile"} to finish on goal.
                </p>
                <Choice
                  label="Race"
                  options={RACES.map((r) => ({ value: r.label, label: r.short }))}
                  value={picked}
                  onChange={setPicked}
                />
                <ul className="wristband num">
                  {band.map((s) => (
                    <li key={s.label}>
                      <span>{s.label}</span>
                      <b>{formatDuration(s.time)}</b>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          </>
        ) : null}
      </div>
      <Toast toast={toast} onClose={closeToast} />
    </>
  );
}
