import { useCallback, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api } from "../api/client";
import type { Effort } from "../api/types";
import { ArchiveTable } from "../components/ArchiveTable";
import { EffortPlot } from "../components/EffortPlot";
import { Empty, Problem } from "../components/Feedback";
import { RunRow } from "../components/RunRow";
import { ThisWeek } from "../components/ThisWeek";
import { TwelveWeeks } from "../components/TwelveWeeks";
import { YearTrack } from "../components/YearTrack";
import { ChevronLeft, ChevronRight, LinkIcon } from "../layout/icons";
import { aerobicEfficiencyPoints, meanMetersPerBeat, splitByWindow } from "../lib/analytics";
import { formatDuration, formatKmShort, isRun } from "../lib/format";
import { useLoad } from "../lib/useLoad";

const ARCHIVE_YEAR_FROM = 2017;
const SPORTS = [
  { value: "", label: "All sports" },
  { value: "running", label: "Running" },
  { value: "cycling", label: "Cycling" },
];

function ordinal(n: number): string {
  const words = ["", "First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth", "Ninth", "Tenth"];
  return words[n] ?? `Lap ${n}:`;
}

function Goal({ effort }: { effort: Effort }) {
  const gap = effort.time_gap_s;
  return (
    <li className="goal">
      <strong>{effort.label === "Half Marathon" ? "Half" : effort.label}</strong>
      <div className="goal-times">
        <span className="big">
          {effort.best_time_s != null ? formatDuration(effort.best_time_s) : "No time yet"}
        </span>
        <span className="soft num">goal {formatDuration(effort.target_time_s)}</span>
      </div>
      <p>
        {gap == null
          ? "Run the distance once to set a mark."
          : gap <= 0
            ? "Goal reached."
            : `${formatDuration(gap)} to find`}
      </p>
    </li>
  );
}

export function DashboardPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const thisYear = new Date().getFullYear();
  const requested = Number(searchParams.get("year") ?? thisYear);
  const year =
    Number.isInteger(requested) && requested >= ARCHIVE_YEAR_FROM && requested <= thisYear
      ? requested
      : thisYear;
  const sport = searchParams.get("sport") ?? "";
  const [copied, setCopied] = useState(false);

  const loadBase = useCallback(async () => {
    const [list, archive, prs, plans] = await Promise.all([
      api.listActivities({ page: 1, page_size: 100 }),
      api.getDashboardArchive({ year_from: ARCHIVE_YEAR_FROM, year_to: thisYear }),
      api.getPRs(),
      api.listTrainingPlans("active"),
    ]);
    return { activities: list.items, archive, prs, plan: plans.items[0] ?? null };
  }, [thisYear]);
  const base = useLoad(loadBase, "Could not load your training.");

  const loadHeatmap = useCallback(() => api.getHeatmap(year), [year]);
  const heat = useLoad(loadHeatmap, "Could not load that year.");

  const loadFiltered = useCallback(
    async () =>
      sport
        ? api.getDashboardArchive({ year_from: ARCHIVE_YEAR_FROM, year_to: thisYear, sport })
        : null,
    [sport, thisYear],
  );
  const filtered = useLoad(loadFiltered, "Could not load that sport.");

  function setParam(key: string, value: string | null) {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next, { replace: true, preventScrollReset: true });
  }
  const showYear = (y: number) => setParam("year", y === thisYear ? null : String(y));

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  const { activities, archive, prs, plan } = base.data ?? {
    activities: [],
    archive: null,
    prs: null,
    plan: null,
  };
  const firstYear = archive?.first_year ?? thisYear;
  const laps = useMemo(
    () => (archive?.ridgeline ?? []).filter((r) => r.year >= firstYear && r.year < year),
    [archive, firstYear, year],
  );

  const efficiency = useMemo(() => {
    const windows = splitByWindow(
      activities.filter((a) => isRun(a.sport)),
      90,
    );
    const recent = meanMetersPerBeat(windows.recent);
    const prior = meanMetersPerBeat(windows.prior);
    const points = [
      ...aerobicEfficiencyPoints(windows.prior).map((p) => ({ ...p, recent: false })),
      ...aerobicEfficiencyPoints(windows.recent).map((p) => ({ ...p, recent: true })),
    ];
    return { recent, prior, points, change: recent && prior ? recent / prior - 1 : null };
  }, [activities]);

  const change = efficiency.change == null ? null : Math.round(efficiency.change * 100);
  const longest = Math.max(1, ...activities.slice(0, 6).map((a) => a.distance_m ?? 0));
  const isEmpty = archive != null && archive.total_activities === 0;

  return (
    <>
      <section className="field" aria-label="Season">
        <div className="wrap season">
          <div className="season-text">
            <h1>{archive && !isEmpty ? `${ordinal(year - firstYear + 1)} lap` : "Your season"}</h1>
            <p className="lede">
              {laps.length > 0
                ? "Each spike is a day. Each lane inside is an earlier year, thicker where you ran more."
                : "Each spike is a day, as long as the distance you covered."}
            </p>
            <div className="btn-row">
              <div className="stepper">
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Previous year"
                  disabled={year <= firstYear}
                  onClick={() => showYear(year - 1)}
                >
                  <ChevronLeft />
                </button>
                <span className="num" aria-live="polite">
                  {year}
                </span>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Next year"
                  disabled={year >= thisYear}
                  onClick={() => showYear(year + 1)}
                >
                  <ChevronRight />
                </button>
              </div>
              <button type="button" className="icon-btn" onClick={() => void copyLink()} aria-label="Copy link to this view" title="Copy link to this view">
                {copied ? <span className="small">Copied</span> : <LinkIcon />}
              </button>
            </div>
            {heat.data ? (
              <p className="num">
                {heat.data.year === thisYear && heat.data.current_streak > 1
                  ? `${heat.data.current_streak} days in a row now. `
                  : ""}
                Longest streak {heat.data.longest_streak} {heat.data.longest_streak === 1 ? "day" : "days"}.
              </p>
            ) : null}
          </div>
          {heat.data ? (
            <YearTrack heatmap={heat.data} laps={laps} onYear={showYear} />
          ) : (
            <div style={{ aspectRatio: "1 / 0.58" }} aria-busy="true" />
          )}
        </div>
      </section>

      <div className="wrap">
        {base.error ? <Problem message={base.error} onRetry={base.reload} /> : null}
        {heat.error ? <Problem message={heat.error} onRetry={heat.reload} /> : null}

        {isEmpty ? (
          <section className="band">
            <Empty
              title="The track is empty"
              action={
                <Link className="btn btn-primary" to="/sync">
                  Add activities
                </Link>
              }
            >
              Connect Garmin, or import a CSV or FIT file, and your days will appear around the
              track.
            </Empty>
          </section>
        ) : null}

        {base.data && !isEmpty ? (
          <>
            <section className="band split" aria-label="This week">
              <ThisWeek activities={activities} plan={plan} />
              <TwelveWeeks activities={activities} />
            </section>

            {prs ? (
              <section className="band" aria-label="Race goals">
                <div className="band-head">
                  <h2>Three times to beat in 2027</h2>
                  <Link to="/kpis">Race the goals</Link>
                </div>
                <ul className="goal-list">
                  {prs.efforts.map((e) => (
                    <Goal key={e.label} effort={e} />
                  ))}
                </ul>
              </section>
            ) : null}

            <section className="band" aria-label="Recent activities">
              <div className="band-head">
                <h2>Latest</h2>
                <Link to="/activities">All activities</Link>
              </div>
              <div style={{ borderTop: "1.5px solid var(--ink)" }}>
                {activities.slice(0, 6).map((a) => (
                  <RunRow key={a.id} activity={a} max={longest} showMonth />
                ))}
              </div>
            </section>

            {efficiency.points.length > 3 ? (
              <section className="band" aria-label="Aerobic efficiency">
                <div className="band-head">
                  <div>
                    <h2>
                      {change == null || Math.abs(change) < 3
                        ? "About the same ground on every heartbeat"
                        : change > 0
                          ? `${change}% further on every heartbeat`
                          : `${-change}% less ground on every heartbeat`}
                    </h2>
                    <p className="soft num">
                      {efficiency.recent != null
                        ? `${efficiency.recent.toFixed(2)} m a beat over the last 90 days`
                        : ""}
                      {efficiency.prior != null ? `, ${efficiency.prior.toFixed(2)} m in the 90 before.` : "."}
                    </p>
                  </div>
                  <div className="legend">
                    <span>
                      <i style={{ background: "var(--mark-run)" }} />
                      Last 90 days
                    </span>
                    <span>
                      <i style={{ background: "var(--mark-other)" }} />
                      90 days before
                    </span>
                  </div>
                </div>
                <EffortPlot points={efficiency.points} />
              </section>
            ) : null}

            {archive ? (
              <section className="band" aria-label="Archive">
                <div className="band-head">
                  <div>
                    <h2>
                      {formatKmShort(Math.round(archive.total_distance_m / 1000) * 1000)} since{" "}
                      {firstYear}
                    </h2>
                    <p className="soft">
                      {archive.total_activities.toLocaleString()} activities, every month on one
                      scale.
                    </p>
                  </div>
                  <div className="choice" role="group" aria-label="Sport">
                    {SPORTS.map((s) => (
                      <button
                        key={s.value}
                        type="button"
                        aria-pressed={sport === s.value}
                        onClick={() => setParam("sport", s.value || null)}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>
                {filtered.error ? (
                  <Problem message={filtered.error} onRetry={filtered.reload} />
                ) : (
                  <ArchiveTable
                    archive={(sport && filtered.data) || archive}
                    year={year}
                    onYear={(y) => {
                      showYear(y);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                  />
                )}
              </section>
            ) : null}
          </>
        ) : null}
      </div>
    </>
  );
}
