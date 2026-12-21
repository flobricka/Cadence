import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api } from "../api/client";
import type {
  ActivitySummary,
  DashboardArchive,
  Heatmap as HeatmapData,
  PRReport,
  TrainingPlan,
} from "../api/types";
import { Heatmap } from "../components/Heatmap";
import { RidgelineChart } from "../components/RidgelineChart";
import { ScatterChart } from "../components/ScatterChart";
import { Sparkline } from "../components/Sparkline";
import { StackedMonthChart } from "../components/StackedMonthChart";
import {
  aerobicEfficiencyPoints,
  aerobicTeLabel,
  last30dDailyKm,
  last30dKm,
  meanMetersPerBeat,
  splitByWindow,
} from "../lib/analytics";
import {
  formatDateTime,
  formatDuration,
  formatKm,
  formatPace,
  sportLabel,
} from "../lib/format";

const ARCHIVE_YEAR_FROM = 2017;

export function DashboardPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const yearParam = Number(searchParams.get("year") ?? new Date().getFullYear());
  const sport = searchParams.get("sport") ?? "";
  const year = Number.isFinite(yearParam) ? yearParam : new Date().getFullYear();

  const [activities, setActivities] = useState<ActivitySummary[]>([]);
  const [archive, setArchive] = useState<DashboardArchive | null>(null);
  const [heatmap, setHeatmap] = useState<HeatmapData | null>(null);
  const [prs, setPrs] = useState<PRReport | null>(null);
  const [plan, setPlan] = useState<TrainingPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [list, archiveData, heat, prReport, plans] = await Promise.all([
          api.listActivities({ page: 1, page_size: 100, sport: sport || undefined }),
          api.getDashboardArchive({
            year_from: ARCHIVE_YEAR_FROM,
            year_to: year,
            sport: sport || undefined,
          }),
          api.getHeatmap(year),
          api.getPRs(),
          api.listTrainingPlans("active"),
        ]);
        if (cancelled) return;
        setActivities(list.items);
        setArchive(archiveData);
        setHeatmap(heat);
        setPrs(prReport);
        setPlan(plans.items[0] ?? null);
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

  // Recent-page activities still power short-window KPI tiles / scatter.
  const chartSource = activities;
  const ridges = useMemo(
    () => archive?.ridgeline ?? [],
    [archive],
  );
  const stacked = useMemo(
    () => archive?.monthly_by_sport ?? [],
    [archive],
  );
  const spark30 = useMemo(() => last30dDailyKm(chartSource), [chartSource]);
  const fiveK = prs?.efforts.find((e) => e.label === "5K");
  const mpb = meanMetersPerBeat(chartSource);
  const windows = useMemo(() => splitByWindow(chartSource, 90), [chartSource]);
  const recentPts = aerobicEfficiencyPoints(windows.recent);
  const priorPts = aerobicEfficiencyPoints(windows.prior);

  const totalKm = (archive?.total_distance_m ?? 0) / 1000;
  const totalCount = archive?.total_activities ?? 0;
  const sinceYear = archive?.first_year ?? ARCHIVE_YEAR_FROM;
  const yearOptions = useMemo(() => {
    const current = new Date().getFullYear();
    return Array.from({ length: 12 }, (_, i) => current - i);
  }, []);

  const planWeeks = useMemo(() => {
    if (!plan) return 5;
    return Math.max(1, ...plan.sessions.map((s) => s.week_number), 5);
  }, [plan]);
  const currentPlanWeek = 1;

  const fiveKProgress =
    fiveK?.best_time_s != null && fiveK.target_time_s
      ? Math.max(0, Math.min(1, fiveK.target_time_s / fiveK.best_time_s))
      : 0;

  function updateParam(key: string, value: string) {
    const next = new URLSearchParams(searchParams);
    if (!value) next.delete(key);
    else next.set(key, value);
    setSearchParams(next);
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  const maxDistance = Math.max(1, ...activities.map((a) => a.distance_m ?? 0));

  return (
    <>
      <section className="hero hero-dashboard" aria-label="Dashboard hero">
        <div className="hero-top">
          <div>
            <p className="muted" style={{ color: "inherit", opacity: 0.8 }}>
              Training archive
            </p>
            <div className="display-metric metric" style={{ marginTop: "0.35rem" }}>
              {loading ? "—" : totalKm.toLocaleString(undefined, { maximumFractionDigits: 0 })}
              <small>km</small>
            </div>
            <p className="hero-sub">
              {loading
                ? "Loading archive…"
                : totalCount === 0
                  ? "No activities in this range yet"
                  : `since ${sinceYear}, in ${totalCount.toLocaleString()} activities`}
            </p>
          </div>
          <div className="pill-row">
            <label className="pill" htmlFor="filter-year">
              <span className="sr-only">Year range</span>
              <select
                id="filter-year"
                value={year}
                onChange={(e) => updateParam("year", e.target.value)}
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    2017–{y}
                  </option>
                ))}
              </select>
            </label>
            <label className="pill" htmlFor="filter-sport">
              <span className="sr-only">Sport filter</span>
              <select
                id="filter-sport"
                value={sport}
                onChange={(e) => updateParam("sport", e.target.value)}
              >
                <option value="">All sports</option>
                <option value="running">Running</option>
                <option value="cycling">Cycling</option>
                <option value="strength">Strength</option>
              </select>
            </label>
            <button type="button" className="pill" onClick={() => void copyLink()}>
              {copied ? "Copied" : "Copy link"}
            </button>
          </div>
        </div>
        <RidgelineChart
          series={ridges}
          currentYear={Math.min(year, new Date().getFullYear())}
          ariaLabel="Multi-year ridgeline of monthly training volume"
        />
      </section>

      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}

      <section className="grid-4" aria-label="KPI strip">
        <div className="kpi-tile">
          <div className="kpi-label">Last 30 days</div>
          <div className="kpi-value metric">{last30dKm(chartSource).toFixed(1)} km</div>
          <Sparkline values={spark30} ariaLabel="Daily volume sparkline for last 30 days" />
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Current 5K benchmark</div>
          <div className="kpi-value metric">
            {fiveK?.best_time_s != null ? formatDuration(fiveK.best_time_s) : "No record yet"}
          </div>
          <div className="checkered-track" role="meter" aria-valuenow={Math.round(fiveKProgress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Progress toward Sub-19">
            <span style={{ width: `${fiveKProgress * 100}%` }} />
          </div>
          <div className="kpi-sub">Toward Sub-19 · {formatPace(fiveK?.best_pace_s_per_km)}</div>
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Aerobic efficiency</div>
          <div className="kpi-value metric">
            {mpb != null ? `${mpb.toFixed(2)}` : "—"}
          </div>
          <div className="kpi-sub">m per beat</div>
          <Sparkline
            values={recentPts.map((p) => p.pace / p.hr)}
            color="var(--mark-strength)"
            ariaLabel="Aerobic efficiency trend sparkline"
          />
        </div>
        <div className="kpi-tile">
          <div className="kpi-label">Rebuild plan</div>
          <div className="kpi-value metric">
            Wk {currentPlanWeek} of {planWeeks}
          </div>
          <div className="week-blocks" aria-hidden="true">
            {Array.from({ length: planWeeks }, (_, i) => (
              <span
                key={i}
                data-done={i + 1 < currentPlanWeek ? "true" : "false"}
                data-now={i + 1 === currentPlanWeek ? "true" : "false"}
              />
            ))}
          </div>
          <div className="kpi-sub">{plan?.name ?? "No active plan"}</div>
        </div>
      </section>

      <section className="grid-2" aria-label="Analytics">
        <div className="panel stack">
          <div className="section-title">
            <h2>Every month, by sport</h2>
            <p className="muted">Runs · Cycling · Other</p>
          </div>
          <StackedMonthChart
            rows={stacked}
            ariaLabel={`Stacked monthly kilometres by sport from ${ARCHIVE_YEAR_FROM} to ${year}`}
          />
        </div>
        <div className="panel stack">
          <div className="section-title">
            <h2>Same pace, fewer beats</h2>
            <p className="muted">Last 90 days vs prior</p>
          </div>
          <ScatterChart
            points={[
              ...priorPts.map((p) => ({
                x: p.pace,
                y: p.hr,
                label: `${p.title} (prior)`,
                group: "prior" as const,
              })),
              ...recentPts.map((p) => ({
                x: p.pace,
                y: p.hr,
                label: `${p.title} (recent)`,
                group: "recent" as const,
              })),
            ]}
            xLabel="Pace (s/km)"
            yLabel="Avg HR"
            ariaLabel="Heart rate versus pace scatter with 90-day improvement band"
          />
        </div>
      </section>

      <section className="section" aria-label="Year heatmap">
        <div className="panel stack">
          <div className="section-title">
            <h2>Year at a glance</h2>
            <p className="metric muted">
              {heatmap
                ? `${heatmap.current_streak} current · ${heatmap.longest_streak} longest · ${heatmap.quiet_weeks} quiet weeks`
                : "—"}
            </p>
          </div>
          {heatmap ? <Heatmap year={heatmap.year} days={heatmap.days} /> : null}
        </div>
      </section>

      <section className="section" aria-label="Recent runs">
        <div className="section-title">
          <h2>Recent runs</h2>
        </div>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">Title</th>
                <th scope="col">Distance</th>
                <th scope="col">Pace</th>
                <th scope="col">Avg / max HR</th>
                <th scope="col">Elevation</th>
                <th scope="col">Aerobic TE</th>
              </tr>
            </thead>
            <tbody>
              {activities.slice(0, 15).map((a) => (
                <tr key={a.id}>
                  <td className="metric">{formatDateTime(a.start_time)}</td>
                  <td>
                    <Link to={`/activities/${a.id}`}>{a.title ?? `Activity ${a.id}`}</Link>
                    <div className="muted" style={{ fontSize: "0.8125rem" }}>
                      {sportLabel(a.sport)}
                    </div>
                  </td>
                  <td className="metric">
                    {formatKm(a.distance_m)}
                    {a.distance_m != null ? (
                      <span
                        className="inline-bar"
                        style={{ width: `${Math.max(8, (a.distance_m / maxDistance) * 96)}px` }}
                        aria-hidden="true"
                      />
                    ) : null}
                  </td>
                  <td className="metric">{formatPace(a.avg_pace_s_per_km)}</td>
                  <td className="metric">
                    {a.avg_hr != null ? Math.round(a.avg_hr) : "—"}
                    {" / "}
                    {a.max_hr != null ? Math.round(a.max_hr) : "—"}
                  </td>
                  <td className="metric">
                    {a.has_streams
                      ? a.elevation_gain_m != null
                        ? `+${Math.round(a.elevation_gain_m)} m`
                        : "—"
                      : "No GPS"}
                  </td>
                  <td className="metric">{aerobicTeLabel(null)}</td>
                </tr>
              ))}
              {!loading && activities.length === 0 ? (
                <tr>
                  <td colSpan={7} className="muted">
                    No activities yet. Import a CSV or FIT file in Sync & settings.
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
