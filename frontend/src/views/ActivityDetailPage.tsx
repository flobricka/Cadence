import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { api } from "../api/client";
import type { ActivityDetail } from "../api/types";
import { RouteMap } from "../components/RouteMap";
import { StreamChart } from "../components/StreamChart";
import { aerobicTeLabel } from "../lib/analytics";
import {
  formatDate,
  formatDuration,
  formatKm,
  formatPace,
} from "../lib/format";

interface SplitRow {
  index: number;
  distance_m: number | null;
  duration_s: number | null;
  pace_s_per_km: number | null;
  avg_hr: number | null;
  elevation_m: number | null;
  cadence: number | null;
}

function zoneBreakdown(hr: Array<number | null | undefined>): number[] {
  const zones: [number, number, number, number, number] = [0, 0, 0, 0, 0];
  for (const value of hr) {
    if (value == null || !Number.isFinite(value)) continue;
    if (value < 120) zones[0] += 1;
    else if (value < 140) zones[1] += 1;
    else if (value < 155) zones[2] += 1;
    else if (value < 170) zones[3] += 1;
    else zones[4] += 1;
  }
  const total = zones.reduce((s, v) => s + v, 0) || 1;
  return zones.map((z) => z / total);
}

export function ActivityDetailPage() {
  const { id } = useParams();
  const activityId = Number(id);
  const [activity, setActivity] = useState<ActivityDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (!Number.isFinite(activityId)) {
        setError("Invalid activity id");
        setLoading(false);
        return;
      }
      try {
        const data = await api.getActivity(activityId);
        if (!cancelled) setActivity(data);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load activity");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [activityId]);

  const splits: SplitRow[] = useMemo(() => {
    const raw = activity?.stream?.splits ?? [];
    return raw.map((split, index) => ({
      index: index + 1,
      distance_m: typeof split.distance_m === "number" ? split.distance_m : null,
      duration_s: typeof split.duration_s === "number" ? split.duration_s : null,
      pace_s_per_km: typeof split.pace_s_per_km === "number" ? split.pace_s_per_km : null,
      avg_hr: typeof split.avg_hr === "number" ? split.avg_hr : null,
      elevation_m:
        typeof split.elevation_gain_m === "number"
          ? split.elevation_gain_m
          : typeof split.elevation_m === "number"
            ? split.elevation_m
            : null,
      cadence: typeof split.avg_cadence === "number" ? split.avg_cadence : null,
    }));
  }, [activity]);

  const avgPace =
    activity?.avg_pace_s_per_km ??
    (splits.length
      ? splits.reduce((s, r) => s + (r.pace_s_per_km ?? 0), 0) /
        Math.max(1, splits.filter((s) => s.pace_s_per_km != null).length)
      : null);

  const zones = useMemo(
    () => zoneBreakdown(activity?.stream?.series?.hr ?? []),
    [activity],
  );

  const highlights = useMemo(() => {
    const withPace = splits.filter((s) => s.pace_s_per_km != null);
    if (!withPace.length) {
      return {
        fastest: null as SplitRow | null,
        slowest: null as SplitRow | null,
        firstHalf: null as number | null,
        secondHalf: null as number | null,
      };
    }
    const fastest = withPace.reduce((a, b) =>
      (a.pace_s_per_km ?? Infinity) <= (b.pace_s_per_km ?? Infinity) ? a : b,
    );
    const slowest = withPace.reduce((a, b) =>
      (a.pace_s_per_km ?? 0) >= (b.pace_s_per_km ?? 0) ? a : b,
    );
    const mid = Math.ceil(withPace.length / 2);
    const first = withPace.slice(0, mid);
    const second = withPace.slice(mid);
    const mean = (rows: SplitRow[]) =>
      rows.reduce((s, r) => s + (r.pace_s_per_km ?? 0), 0) / Math.max(1, rows.length);
    return {
      fastest,
      slowest,
      firstHalf: mean(first),
      secondHalf: second.length ? mean(second) : null,
    };
  }, [splits]);

  const maxDiff = Math.max(
    1,
    ...splits.map((s) =>
      s.pace_s_per_km != null && avgPace != null ? Math.abs(s.pace_s_per_km - avgPace) : 0,
    ),
  );

  return (
    <>
      <section className="hero hero-activity" aria-label="Activity hero">
        <svg className="topo-lines" viewBox="0 0 800 400" aria-hidden="true">
          {[40, 80, 120, 160, 200, 240, 280, 320].map((y) => (
            <path
              key={y}
              d={`M0 ${y} Q 200 ${y - 18} 400 ${y} T 800 ${y}`}
              fill="none"
              stroke="#8CE3C0"
              strokeWidth="1"
            />
          ))}
        </svg>
        <div className="hero-top" style={{ position: "relative" }}>
          <div style={{ flex: 1, minWidth: "16rem" }}>
            <p style={{ opacity: 0.8 }}>
              <Link to="/activities">Activity</Link>
              {" / "}
              {activity ? formatDate(activity.start_time) : "…"}
            </p>
            <h1 style={{ marginTop: "0.35rem" }}>
              {activity?.title ?? (loading ? "Loading…" : "Activity")}
            </h1>
            <div className="grid-2" style={{ marginTop: "1.25rem" }}>
              <div>
                <div className="kpi-label" style={{ color: "inherit", opacity: 0.75 }}>
                  Distance
                </div>
                <div className="kpi-value metric" style={{ color: "inherit" }}>
                  {formatKm(activity?.distance_m)}
                </div>
              </div>
              <div>
                <div className="kpi-label" style={{ color: "inherit", opacity: 0.75 }}>
                  Duration
                </div>
                <div className="kpi-value metric" style={{ color: "inherit" }}>
                  {formatDuration(activity?.duration_s)}
                </div>
              </div>
              <div>
                <div className="kpi-label" style={{ color: "inherit", opacity: 0.75 }}>
                  Avg pace
                </div>
                <div className="kpi-value metric" style={{ color: "inherit" }}>
                  {formatPace(activity?.avg_pace_s_per_km)}
                </div>
              </div>
              <div>
                <div className="kpi-label" style={{ color: "inherit", opacity: 0.75 }}>
                  Avg / max HR
                </div>
                <div className="kpi-value metric" style={{ color: "inherit" }}>
                  {activity?.avg_hr != null ? Math.round(activity.avg_hr) : "—"}
                  {" / "}
                  {activity?.max_hr != null ? Math.round(activity.max_hr) : "—"}
                </div>
              </div>
              <div>
                <div className="kpi-label" style={{ color: "inherit", opacity: 0.75 }}>
                  Elevation gain
                </div>
                <div className="kpi-value metric" style={{ color: "inherit" }}>
                  {activity?.elevation_gain_m != null
                    ? `+${Math.round(activity.elevation_gain_m)} m`
                    : "No GPS"}
                </div>
              </div>
              <div>
                <div className="kpi-label" style={{ color: "inherit", opacity: 0.75 }}>
                  Cadence
                </div>
                <div className="kpi-value metric" style={{ color: "inherit" }}>
                  {activity?.avg_cadence != null ? Math.round(activity.avg_cadence) : "—"}
                </div>
              </div>
              <div>
                <div className="kpi-label" style={{ color: "inherit", opacity: 0.75 }}>
                  Aerobic TE
                </div>
                <div className="kpi-value metric" style={{ color: "inherit" }}>
                  {aerobicTeLabel(activity?.raw_summary)}
                </div>
              </div>
            </div>
          </div>
          <div style={{ flex: 1, minWidth: "16rem", position: "relative" }}>
            <RouteMap stream={activity?.stream} />
          </div>
        </div>
      </section>

      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}

      {activity ? (
        <>
          <section className="section">
            <div className="panel stack">
              <div className="section-title">
                <h2>Faster as it went on</h2>
                <p className="muted">Diverging pace + HR zones</p>
              </div>
              <StreamChart stream={activity.stream} avgPace={activity.avg_pace_s_per_km} />
            </div>
          </section>

          <section className="grid-2">
            <div className="panel stack">
              <div className="section-title">
                <h2>Half the run was in zone 4</h2>
              </div>
              {["Z1", "Z2", "Z3", "Z4", "Z5"].map((label, i) => (
                <div key={label}>
                  <div className="row-between">
                    <span>{label}</span>
                    <span className="metric muted">{Math.round((zones[i] ?? 0) * 100)}%</span>
                  </div>
                  <div className="progress-bar" style={{ marginTop: "0.35rem" }}>
                    <span
                      style={{
                        width: `${(zones[i] ?? 0) * 100}%`,
                        background: "var(--mark-cycle)",
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
            <div className="panel grid-2">
              <div className="kpi">
                <div className="kpi-label">Fastest km</div>
                <div className="kpi-value metric">
                  {highlights.fastest
                    ? formatPace(highlights.fastest.pace_s_per_km)
                    : "Unavailable"}
                </div>
              </div>
              <div className="kpi">
                <div className="kpi-label">Slowest km</div>
                <div className="kpi-value metric">
                  {highlights.slowest
                    ? formatPace(highlights.slowest.pace_s_per_km)
                    : "Unavailable"}
                </div>
              </div>
              <div className="kpi">
                <div className="kpi-label">First half</div>
                <div className="kpi-value metric">{formatPace(highlights.firstHalf)}</div>
              </div>
              <div className="kpi">
                <div className="kpi-label">Second half</div>
                <div className="kpi-value metric">{formatPace(highlights.secondHalf)}</div>
              </div>
            </div>
          </section>

          <section className="section">
            <div className="section-title">
              <h2>Kilometre splits</h2>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Km</th>
                    <th scope="col">Pace</th>
                    <th scope="col">Slower or faster</th>
                    <th scope="col">Diff (s)</th>
                    <th scope="col">Avg HR</th>
                    <th scope="col">Gain (m)</th>
                    <th scope="col">Cadence</th>
                  </tr>
                </thead>
                <tbody>
                  {splits.map((split) => {
                    const diff =
                      split.pace_s_per_km != null && avgPace != null
                        ? split.pace_s_per_km - avgPace
                        : null;
                    const widthPct =
                      diff != null ? Math.min(100, (Math.abs(diff) / maxDiff) * 100) : 0;
                    return (
                      <tr key={split.index}>
                        <td className="metric">{split.index}</td>
                        <td className="metric">{formatPace(split.pace_s_per_km)}</td>
                        <td>
                          <div
                            style={{
                              position: "relative",
                              height: "0.55rem",
                              background: "var(--surface-subtle)",
                              borderRadius: 999,
                            }}
                          >
                            <span
                              style={{
                                position: "absolute",
                                top: 0,
                                bottom: 0,
                                left: diff != null && diff < 0 ? `calc(50% - ${widthPct / 2}%)` : "50%",
                                width: `${widthPct / 2}%`,
                                borderRadius: 999,
                                background: diff != null && diff < 0 ? "var(--mark-run)" : "var(--mark-coral)",
                              }}
                            />
                          </div>
                        </td>
                        <td className="metric">
                          {diff == null
                            ? "—"
                            : `${diff > 0 ? "+" : diff < 0 ? "−" : ""}${Math.abs(Math.round(diff))}`}
                        </td>
                        <td className="metric">
                          {split.avg_hr != null ? Math.round(split.avg_hr) : "—"}
                        </td>
                        <td className="metric">
                          {split.elevation_m != null ? Math.round(split.elevation_m) : "—"}
                        </td>
                        <td className="metric">
                          {split.cadence != null ? Math.round(split.cadence) : "—"}
                        </td>
                      </tr>
                    );
                  })}
                  <tr>
                    <td>
                      <strong>All</strong>
                    </td>
                    <td className="metric">{formatPace(avgPace)}</td>
                    <td className="muted">Summary</td>
                    <td className="metric">0</td>
                    <td className="metric">
                      {activity.avg_hr != null ? Math.round(activity.avg_hr) : "—"}
                    </td>
                    <td className="metric">
                      {activity.elevation_gain_m != null
                        ? Math.round(activity.elevation_gain_m)
                        : "—"}
                    </td>
                    <td className="metric">
                      {activity.avg_cadence != null ? Math.round(activity.avg_cadence) : "—"}
                    </td>
                  </tr>
                  {splits.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="muted">
                        No lap splits attached. Upload a FIT file to enrich this activity.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </section>
        </>
      ) : null}
    </>
  );
}
