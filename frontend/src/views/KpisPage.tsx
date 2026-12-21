import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import type { Effort, PRReport } from "../api/types";
import { TrackLanes } from "../components/TrackLanes";
import {
  formatDate,
  formatDuration,
  formatKm,
  formatPace,
  formatPaceGap,
} from "../lib/format";

function effortValue(effort: Effort | undefined, kind: "time" | "pace"): string {
  if (!effort || effort.best_time_s == null) return "No record yet";
  return kind === "time"
    ? formatDuration(effort.best_time_s)
    : formatPace(effort.best_pace_s_per_km);
}

export function KpisPage() {
  const [report, setReport] = useState<PRReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await api.getPRs();
        if (!cancelled) setReport(data);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load PRs");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const headline = useMemo(() => {
    if (!report) return "Benchmarks toward 2027";
    const ranked = [...report.efforts]
      .filter((e) => e.pace_gap_s_per_km != null)
      .sort((a, b) => (b.pace_gap_s_per_km ?? 0) - (a.pace_gap_s_per_km ?? 0));
    const furthest = ranked[0];
    if (!furthest) return "No race benchmarks yet";
    const short = furthest.label === "Half Marathon" ? "Half" : furthest.label;
    return `The ${short} is furthest from the line`;
  }, [report]);

  return (
    <>
      <section className="hero hero-kpis" aria-label="KPIs hero">
        <div className="hero-top">
          <div>
            <h1>{headline}</h1>
            <p className="hero-sub">
              Sub-19 5K · Sub-40 10K · Sub-1:30 Half — pace gaps in s/km against the 2027 targets.
            </p>
          </div>
        </div>
        {report ? <TrackLanes efforts={report.efforts} /> : null}
        {loading ? <p style={{ opacity: 0.8 }}>Loading benchmarks…</p> : null}
      </section>

      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}

      {report ? (
        <>
          <section className="section">
            <div className="section-title">
              <h2>Benchmarks and gaps</h2>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Distance</th>
                    <th scope="col">All-time PR</th>
                    <th scope="col">Current benchmark</th>
                    <th scope="col">2027 target</th>
                    <th scope="col">Pace gap</th>
                  </tr>
                </thead>
                <tbody>
                  {report.efforts.map((effort) => (
                    <tr key={effort.label}>
                      <td>{effort.label}</td>
                      <td className="metric">
                        {effort.activity_id ? (
                          <Link to={`/activities/${effort.activity_id}`}>
                            {effortValue(effort, "time")}
                          </Link>
                        ) : (
                          effortValue(effort, "time")
                        )}
                        <div className="muted" style={{ fontSize: "0.8125rem" }}>
                          {effort.achieved_at ? formatDate(effort.achieved_at) : "Unavailable"}
                        </div>
                      </td>
                      <td className="metric">{effortValue(effort, "pace")}</td>
                      <td className="metric">
                        {effort.target_time_s != null
                          ? formatDuration(effort.target_time_s)
                          : "Unavailable"}
                      </td>
                      <td className="metric track-lane-gap">
                        {effort.pace_gap_s_per_km != null
                          ? formatPaceGap(effort.pace_gap_s_per_km)
                          : "No record yet"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className="grid-2">
            <div className="kpi-tile">
              <div className="kpi-label">Longest run</div>
              <div className="kpi-value metric">
                {report.longest_run.distance_m != null
                  ? formatKm(report.longest_run.distance_m)
                  : "No record yet"}
              </div>
              <div className="kpi-sub metric">
                {report.longest_run.best_time_s != null
                  ? formatDuration(report.longest_run.best_time_s)
                  : "Unavailable"}
                {report.longest_run.achieved_at
                  ? ` · ${formatDate(report.longest_run.achieved_at)}`
                  : ""}
              </div>
              {report.longest_run.activity_id ? (
                <Link to={`/activities/${report.longest_run.activity_id}`}>Open activity</Link>
              ) : null}
            </div>
            <div className="kpi-tile">
              <div className="kpi-label">Biggest climb</div>
              <div className="kpi-value metric">
                {report.biggest_climb.best_time_s != null
                  ? `${Math.round(report.biggest_climb.best_time_s)} m`
                  : "No record yet"}
              </div>
              <div className="kpi-sub metric">
                {report.biggest_climb.distance_m != null
                  ? formatKm(report.biggest_climb.distance_m)
                  : "Unavailable"}
                {report.biggest_climb.achieved_at
                  ? ` · ${formatDate(report.biggest_climb.achieved_at)}`
                  : ""}
              </div>
              {report.biggest_climb.activity_id ? (
                <Link to={`/activities/${report.biggest_climb.activity_id}`}>Open activity</Link>
              ) : null}
            </div>
          </section>
        </>
      ) : null}
    </>
  );
}
