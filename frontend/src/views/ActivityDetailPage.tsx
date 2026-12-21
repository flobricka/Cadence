import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { api } from "../api/client";
import type { ActivityDetail } from "../api/types";
import { RouteMap } from "../components/RouteMap";
import { StreamChart } from "../components/StreamChart";
import {
  formatDateTime,
  formatDuration,
  formatKm,
  formatPace,
  sportLabel,
} from "../lib/format";

interface SplitRow {
  index: number;
  distance_m: number | null;
  duration_s: number | null;
  pace_s_per_km: number | null;
  avg_hr: number | null;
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
    }));
  }, [activity]);

  const maxPace = Math.max(
    0,
    ...splits.map((s) => s.pace_s_per_km).filter((p): p is number => p != null),
  );

  return (
    <>
      <header className="page-header">
        <div>
          <p className="muted">
            <Link to="/">Dashboard</Link>
            {" / "}
            Activity
          </p>
          <h1>{activity?.title ?? (loading ? "Loading…" : "Activity")}</h1>
          <p>
            {activity
              ? `${sportLabel(activity.sport)} · ${formatDateTime(activity.start_time)} · ${activity.source}`
              : "Detail view"}
          </p>
        </div>
      </header>

      {loading ? <p className="muted">Loading…</p> : null}
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}

      {activity ? (
        <>
          <section className="section grid-2" aria-label="Route and summary">
            <RouteMap stream={activity.stream} />
            <div className="panel grid-2" style={{ alignContent: "start" }}>
              <div className="kpi">
                <div className="kpi-label">Distance</div>
                <div className="kpi-value metric">{formatKm(activity.distance_m)}</div>
              </div>
              <div className="kpi">
                <div className="kpi-label">Time</div>
                <div className="kpi-value metric">{formatDuration(activity.duration_s)}</div>
              </div>
              <div className="kpi">
                <div className="kpi-label">Avg pace</div>
                <div className="kpi-value metric">{formatPace(activity.avg_pace_s_per_km)}</div>
              </div>
              <div className="kpi">
                <div className="kpi-label">Avg HR</div>
                <div className="kpi-value metric">
                  {activity.avg_hr != null ? `${Math.round(activity.avg_hr)}` : "—"}
                </div>
              </div>
              <div className="kpi">
                <div className="kpi-label">Elevation</div>
                <div className="kpi-value metric">
                  {activity.elevation_gain_m != null
                    ? `+${Math.round(activity.elevation_gain_m)} m`
                    : "—"}
                </div>
              </div>
              <div className="kpi">
                <div className="kpi-label">Cadence</div>
                <div className="kpi-value metric">
                  {activity.avg_cadence != null ? Math.round(activity.avg_cadence) : "—"}
                </div>
              </div>
            </div>
          </section>

          <section className="section" aria-label="Streams">
            <div className="panel stack">
              <div className="section-title">
                <h2>Pace & HR streams</h2>
                <p>Synced crosshair · keyboard arrows</p>
              </div>
              <StreamChart stream={activity.stream} />
            </div>
          </section>

          <section className="section" aria-label="Splits">
            <div className="section-title">
              <h2>Splits</h2>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Km</th>
                    <th scope="col">Time</th>
                    <th scope="col">Pace</th>
                    <th scope="col">Avg HR</th>
                  </tr>
                </thead>
                <tbody>
                  {splits.map((split) => (
                    <tr key={split.index}>
                      <td className="metric">{split.index}</td>
                      <td className="metric">{formatDuration(split.duration_s)}</td>
                      <td className="metric">
                        {formatPace(split.pace_s_per_km)}
                        {split.pace_s_per_km != null && maxPace > 0 ? (
                          <span
                            className="inline-bar"
                            style={{
                              width: `${Math.max(8, (split.pace_s_per_km / maxPace) * 96)}px`,
                            }}
                            aria-hidden="true"
                          />
                        ) : null}
                      </td>
                      <td className="metric">
                        {split.avg_hr != null ? Math.round(split.avg_hr) : "—"}
                      </td>
                    </tr>
                  ))}
                  {splits.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="muted">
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
