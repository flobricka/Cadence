import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import type { Effort, PRReport } from "../api/types";
import {
  formatDate,
  formatDuration,
  formatGapSeconds,
  formatKm,
  formatPace,
  formatPaceGap,
} from "../lib/format";

function gapProgress(effort: Effort): number {
  if (effort.best_time_s == null || effort.target_time_s == null || effort.target_time_s <= 0) {
    return 0;
  }
  const ratio = effort.target_time_s / effort.best_time_s;
  return Math.max(0, Math.min(1, ratio));
}

function EffortRows({ efforts }: { efforts: Effort[] }) {
  return (
    <div className="table-wrap">
      <table className="data">
        <thead>
          <tr>
            <th scope="col">Distance</th>
            <th scope="col">All-time PR</th>
            <th scope="col">Pace</th>
            <th scope="col">2027 target</th>
            <th scope="col">Time gap</th>
            <th scope="col">Pace gap</th>
            <th scope="col">Progress</th>
          </tr>
        </thead>
        <tbody>
          {efforts.map((effort) => (
            <tr key={effort.label}>
              <td>{effort.label}</td>
              <td className="metric">
                {effort.activity_id ? (
                  <Link to={`/activities/${effort.activity_id}`}>
                    {formatDuration(effort.best_time_s)}
                  </Link>
                ) : (
                  formatDuration(effort.best_time_s)
                )}
                <div className="muted" style={{ fontSize: "0.8125rem" }}>
                  {formatDate(effort.achieved_at)}
                </div>
              </td>
              <td className="metric">{formatPace(effort.best_pace_s_per_km)}</td>
              <td className="metric">{formatDuration(effort.target_time_s)}</td>
              <td className="metric">{formatGapSeconds(effort.time_gap_s)}</td>
              <td className="metric">{formatPaceGap(effort.pace_gap_s_per_km)}</td>
              <td style={{ minWidth: "8rem" }}>
                <div
                  className="gap-bar"
                  role="meter"
                  aria-label={`${effort.label} progress toward target`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(gapProgress(effort) * 100)}
                >
                  <span style={{ width: `${gapProgress(effort) * 100}%` }} />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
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

  return (
    <>
      <header className="page-header">
        <div>
          <h1>KPIs & PRs</h1>
          <p>Best efforts against Sub-19 5K / Sub-40 10K / Sub-1:30 HM.</p>
        </div>
      </header>

      {loading ? <p className="muted">Loading…</p> : null}
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}

      {report ? (
        <>
          <section className="section">
            <div className="section-title">
              <h2>Race benchmarks</h2>
              <p className="metric">
                Targets {formatDuration(report.targets["5K"])} /{" "}
                {formatDuration(report.targets["10K"])} /{" "}
                {formatDuration(report.targets["Half Marathon"])}
              </p>
            </div>
            <EffortRows efforts={report.efforts} />
          </section>

          <section className="section grid-2">
            <div className="panel">
              <div className="kpi-label">Longest run</div>
              <div className="kpi-value metric">{formatKm(report.longest_run.distance_m)}</div>
              <div className="kpi-sub metric">
                {formatDuration(report.longest_run.best_time_s)} ·{" "}
                {formatDate(report.longest_run.achieved_at)}
              </div>
              {report.longest_run.activity_id ? (
                <p style={{ marginTop: "0.75rem" }}>
                  <Link to={`/activities/${report.longest_run.activity_id}`}>Open activity</Link>
                </p>
              ) : null}
            </div>
            <div className="panel">
              <div className="kpi-label">Biggest climb</div>
              <div className="kpi-value metric">
                {report.biggest_climb.best_time_s != null
                  ? `${Math.round(report.biggest_climb.best_time_s)} m`
                  : "—"}
              </div>
              <div className="kpi-sub metric">
                {formatKm(report.biggest_climb.distance_m)} ·{" "}
                {formatDate(report.biggest_climb.achieved_at)}
              </div>
              {report.biggest_climb.activity_id ? (
                <p style={{ marginTop: "0.75rem" }}>
                  <Link to={`/activities/${report.biggest_climb.activity_id}`}>Open activity</Link>
                </p>
              ) : null}
            </div>
          </section>

          <section className="section">
            <div className="panel stack">
              <div className="section-title">
                <h2>Target proximity</h2>
                <p>Bars grow from 0 toward the 2027 mark</p>
              </div>
              <div className="stack">
                {report.efforts.map((effort) => (
                  <div key={effort.label}>
                    <div className="row-between">
                      <strong>{effort.label}</strong>
                      <span className="metric muted">
                        {Math.round(gapProgress(effort) * 100)}%
                      </span>
                    </div>
                    <div className="gap-bar" style={{ marginTop: "0.4rem" }}>
                      <span
                        style={{
                          width: `${gapProgress(effort) * 100}%`,
                          background:
                            effort.label === "5K"
                              ? "var(--mark-run)"
                              : effort.label === "10K"
                                ? "var(--mark-strength)"
                                : "var(--mark-cycle)",
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </>
      ) : null}
    </>
  );
}
