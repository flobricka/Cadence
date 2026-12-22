import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import type { Effort } from "../api/types";
import { Problem } from "../components/Feedback";
import { RaceLanes } from "../components/RaceLanes";
import { PlayIcon } from "../layout/icons";
import { formatDate, formatDuration, formatKmShort, formatPace } from "../lib/format";
import { paceBand } from "../lib/raceLanes";
import { useLoad } from "../lib/useLoad";

/** Official distances: a recorded race is rarely exactly this long. */
const RACE_METRES: Record<string, number> = { "5K": 5000, "10K": 10000, "Half Marathon": 21097.5 };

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
  const [picked, setPicked] = useState("Half Marathon");

  const efforts = useMemo(
    () =>
      (report?.efforts ?? []).map((e) => ({ ...e, distance_m: RACE_METRES[e.label] ?? e.distance_m })),
    [report],
  );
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
              Your best times against your 2027 goals, both at even pace. This is where you are when
              the goal crosses the line.
            </p>
          </div>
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
        {efforts.length ? (
          <RaceLanes efforts={efforts} runId={runId} />
        ) : (
          <div className="lanes" style={{ height: 412 }} aria-busy={!error} />
        )}
      </section>

      <div className="wrap">
        {error ? <Problem message={error} onRetry={reload} /> : null}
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
                                ? `${Math.round(e.pace_gap_s_per_km)} s per km`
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
                      {formatKmShort(report.longest_run.distance_m)}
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
                      {report.biggest_climb.best_time_s != null
                        ? `${Math.round(report.biggest_climb.best_time_s)} m`
                        : "—"}
                    </p>
                    <p className="soft num">
                      {report.biggest_climb.distance_m != null
                        ? `over ${formatKmShort(report.biggest_climb.distance_m)}, ${formatDate(report.biggest_climb.achieved_at)}`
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
                  When to pass each kilometre to finish on goal.
                </p>
                <div className="choice" role="group" aria-label="Race">
                  {efforts.map((e) => (
                    <button
                      key={e.label}
                      type="button"
                      aria-pressed={e.label === chosen?.label}
                      onClick={() => setPicked(e.label)}
                    >
                      {e.label === "Half Marathon" ? "Half" : e.label}
                    </button>
                  ))}
                </div>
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
    </>
  );
}
