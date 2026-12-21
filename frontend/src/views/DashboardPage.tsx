import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api } from "../api/client";
import type { ActivitySummary, Heatmap as HeatmapData, PRReport } from "../api/types";
import { BarChart } from "../components/BarChart";
import { Heatmap } from "../components/Heatmap";
import { ScatterChart } from "../components/ScatterChart";
import {
  aerobicEfficiencyPoints,
  last30dKm,
  monthlyKmSeries,
  weeklyVolumePace,
} from "../lib/analytics";
import {
  formatDateTime,
  formatDuration,
  formatKm,
  formatPace,
  sportLabel,
} from "../lib/format";

export function DashboardPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const yearParam = Number(searchParams.get("year") ?? new Date().getFullYear());
  const sport = searchParams.get("sport") ?? "";
  const year = Number.isFinite(yearParam) ? yearParam : new Date().getFullYear();

  const [activities, setActivities] = useState<ActivitySummary[]>([]);
  const [heatmap, setHeatmap] = useState<HeatmapData | null>(null);
  const [prs, setPrs] = useState<PRReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [list, heat, prReport] = await Promise.all([
          api.listActivities({ page: 1, page_size: 100, sport: sport || undefined }),
          api.getHeatmap(year),
          api.getPRs(),
        ]);
        if (cancelled) return;
        setActivities(list.items);
        setHeatmap(heat);
        setPrs(prReport);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load dashboard");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [year, sport]);

  const monthly = useMemo(() => monthlyKmSeries(activities, 2017, 2026), [activities]);
  const weekly = useMemo(() => weeklyVolumePace(activities, 12), [activities]);
  const aePoints = useMemo(() => aerobicEfficiencyPoints(activities), [activities]);
  const fiveK = prs?.efforts.find((e) => e.label === "5K");
  const oct2025Index = monthly.findIndex((m) => m.year === 2025 && m.month === 10);

  const yearOptions = useMemo(() => {
    const current = new Date().getFullYear();
    return Array.from({ length: 12 }, (_, i) => current - i);
  }, []);

  function updateParam(key: string, value: string) {
    const next = new URLSearchParams(searchParams);
    if (!value) next.delete(key);
    else next.set(key, value);
    setSearchParams(next);
  }

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Dashboard</h1>
          <p>Recent training, volume trends, and year-at-a-glance density.</p>
        </div>
        <div className="row">
          <div className="field">
            <label htmlFor="filter-year">Year</label>
            <select
              id="filter-year"
              value={year}
              onChange={(e) => updateParam("year", e.target.value)}
            >
              {yearOptions.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="filter-sport">Sport</label>
            <select
              id="filter-sport"
              value={sport}
              onChange={(e) => updateParam("sport", e.target.value)}
            >
              <option value="">All</option>
              <option value="running">Running</option>
              <option value="cycling">Cycling</option>
              <option value="strength">Strength</option>
            </select>
          </div>
        </div>
      </header>

      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
      {loading ? <p className="muted">Loading…</p> : null}

      <section className="section" aria-label="KPI strip">
        <div className="panel grid-4">
          <div className="kpi">
            <div className="kpi-label">30d volume</div>
            <div className="kpi-value metric">{last30dKm(activities).toFixed(1)} km</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">5K benchmark</div>
            <div className="kpi-value metric">{formatDuration(fiveK?.best_time_s)}</div>
            <div className="kpi-sub metric">{formatPace(fiveK?.best_pace_s_per_km)}</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Aerobic efficiency</div>
            <div className="kpi-value metric">
              {aePoints.length
                ? (aePoints.reduce((s, p) => s + p.pace / p.hr, 0) / aePoints.length).toFixed(2)
                : "—"}
            </div>
            <div className="kpi-sub">pace ÷ avg HR</div>
          </div>
          <div className="kpi">
            <div className="kpi-label">Rebuild week</div>
            <div className="kpi-value metric">
              {weekly.length ? weekly[weekly.length - 1]?.km.toFixed(1) : "0.0"} km
            </div>
            <div className="kpi-sub">current week volume</div>
          </div>
        </div>
      </section>

      <section className="section grid-2" aria-label="Trends">
        <div className="panel stack">
          <div className="section-title">
            <h2>Monthly km</h2>
            <p>2017–2026 · zero baseline</p>
          </div>
          <BarChart
            values={monthly.map((m) => m.km)}
            labels={monthly.map((m) => m.label)}
            annotateIndex={oct2025Index >= 0 ? oct2025Index : undefined}
            annotateLabel="Oct 2025"
            ariaLabel="Monthly kilometers from 2017 to 2026"
          />
        </div>
        <div className="panel stack">
          <div className="section-title">
            <h2>Aerobic efficiency</h2>
            <p>Pace vs average HR</p>
          </div>
          <ScatterChart
            points={aePoints.map((p) => ({
              x: p.pace,
              y: p.hr,
              label: `${p.title}: ${formatPace(p.pace)} @ ${Math.round(p.hr)} bpm`,
            }))}
            xLabel="Pace (s/km)"
            yLabel="Avg HR"
            ariaLabel="Scatter of pace versus average heart rate"
          />
        </div>
      </section>

      <section className="section" aria-label="Weekly volume and pace">
        <div className="panel stack">
          <div className="section-title">
            <h2>Weekly volume & pace</h2>
            <p>Last 12 weeks</p>
          </div>
          <BarChart
            values={weekly.map((w) => w.km)}
            labels={weekly.map((w) => `${w.label}: ${w.km.toFixed(1)} km`)}
            ariaLabel="Weekly training volume for the last 12 weeks"
          />
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Week</th>
                  <th scope="col">Volume</th>
                  <th scope="col">Avg pace</th>
                </tr>
              </thead>
              <tbody>
                {weekly.map((w) => (
                  <tr key={w.weekStart}>
                    <td className="metric">{w.label}</td>
                    <td className="metric">{w.km.toFixed(1)} km</td>
                    <td className="metric">{formatPace(w.avgPace)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="section" aria-label="Year heatmap">
        <div className="panel stack">
          <div className="section-title">
            <h2>Year at a glance</h2>
            <p className="metric">
              {heatmap
                ? `${heatmap.current_streak} current · ${heatmap.longest_streak} longest · ${heatmap.quiet_weeks} quiet weeks`
                : "—"}
            </p>
          </div>
          {heatmap ? <Heatmap year={heatmap.year} days={heatmap.days} /> : null}
          {heatmap ? (
            <p className="muted metric">
              {heatmap.total_activities} activities · {formatKm(heatmap.total_distance_m)} ·{" "}
              {formatDuration(heatmap.total_duration_s)}
            </p>
          ) : null}
        </div>
      </section>

      <section className="section" aria-label="Recent activities">
        <div className="section-title">
          <h2>Recent activities</h2>
        </div>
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
              {activities.slice(0, 15).map((a) => (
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
              {!loading && activities.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted">
                    No activities yet. Import a CSV or FIT file in Sync & Settings.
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
