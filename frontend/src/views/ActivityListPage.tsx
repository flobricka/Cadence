import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import type { ActivitySummary } from "../api/types";
import {
  formatDateTime,
  formatDuration,
  formatKm,
  formatPace,
  sportLabel,
} from "../lib/format";

export function ActivityListPage() {
  const [items, setItems] = useState<ActivitySummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const data = await api.listActivities({ page: 1, page_size: 50 });
        if (!cancelled) setItems(data.items);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load activities");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  const latest = items[0];

  return (
    <>
      <section className="hero hero-activity" aria-label="Activity list hero">
        <div className="hero-top">
          <div>
            <p style={{ opacity: 0.8 }}>Activity</p>
            <h1>{latest?.title ?? "Recent activities"}</h1>
            <p className="hero-sub">
              {latest
                ? `${sportLabel(latest.sport)} · ${formatDateTime(latest.start_time)}`
                : "Open a run for the topographic detail view."}
            </p>
          </div>
          {latest ? (
            <Link className="pill pill-light" to={`/activities/${latest.id}`}>
              Open latest
            </Link>
          ) : null}
        </div>
      </section>

      {loading ? <p className="muted">Loading…</p> : null}
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}

      <section className="section">
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Title</th>
                <th scope="col">Sport</th>
                <th scope="col">Distance</th>
                <th scope="col">Time</th>
                <th scope="col">Pace</th>
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id}>
                  <td className="metric">{formatDateTime(a.start_time)}</td>
                  <td>
                    <Link to={`/activities/${a.id}`}>{a.title ?? `Activity ${a.id}`}</Link>
                  </td>
                  <td>{sportLabel(a.sport)}</td>
                  <td className="metric">{formatKm(a.distance_m)}</td>
                  <td className="metric">{formatDuration(a.duration_s)}</td>
                  <td className="metric">{formatPace(a.avg_pace_s_per_km)}</td>
                </tr>
              ))}
              {!loading && items.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted">
                    No activities yet.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
