import { useCallback, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api } from "../api/client";
import type { BlockId, Effort } from "../api/types";
import { ArchiveTable } from "../components/ArchiveTable";
import { Choice } from "../components/Choice";
import { EffortPlot } from "../components/EffortPlot";
import { Empty, Problem, Skeleton, Toast, type ToastMessage } from "../components/Feedback";
import { OverviewGrid } from "../components/OverviewGrid";
import { RunRow } from "../components/RunRow";
import { ThisWeek } from "../components/ThisWeek";
import { TwelveWeeks } from "../components/TwelveWeeks";
import { YearTrack } from "../components/YearTrack";
import { ChevronLeft, ChevronRight } from "../layout/icons";
import { aerobicEfficiencyPoints, meanMetersPerBeat, splitByWindow } from "../lib/analytics";
import { LENSES, type Lens } from "../lib/lens";
import { formatDistanceWhole, formatDuration, isRun } from "../lib/format";
import { goalYears } from "../lib/races";
import { useLoad } from "../lib/useLoad";

const ARCHIVE_YEAR_FROM = 2017;
const SPORTS = [
  { value: "", label: "All" },
  { value: "running", label: "Runs" },
  { value: "cycling", label: "Rides" },
];
const LENS_COPY: Record<Lens, string> = {
  distance: "Each spike is a day, as long as the distance you covered.",
  time: "Each spike is a day, as long as the time you spent moving.",
  climb: "Each spike is a day, as long as the climb.",
};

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

function OverviewSkeleton() {
  return (
    <div className="overview-grid" aria-busy="true" aria-label="Loading overview">
      {[0, 1, 2, 3].map((i) => (
        <div className="block" key={i} data-wide={i < 2}>
          <Skeleton shape="text" height="1.75rem" width={i % 2 ? "40%" : "55%"} />
          <Skeleton shape="block" height={i < 2 ? 180 : 120} style={{ marginTop: 16 }} />
        </div>
      ))}
    </div>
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
  const lens = LENSES.find((l) => l.value === searchParams.get("show"))?.value ?? "distance";
  const [copied, setCopied] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const closeToast = useCallback(() => setToast(null), []);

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

  const loadHeatmap = useCallback(async () => {
    const [current, previous] = await Promise.all([
      api.getHeatmap(year, sport || undefined),
      // Only for the comparison; the year stands on its own without it.
      year > ARCHIVE_YEAR_FROM
        ? api.getHeatmap(year - 1, sport || undefined).catch(() => null)
        : null,
    ]);
    return { current, previous };
  }, [year, sport]);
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
  const laps = useMemo(() => {
    const earlier = (archive?.ridgeline ?? []).filter((r) => r.year >= firstYear && r.year < year);
    if (sport !== "running" && sport !== "cycling") return earlier;
    return earlier.map((lap) => {
      const months = Array.from({ length: 12 }, () => 0);
      for (const m of archive?.monthly_by_sport ?? []) {
        if (m.year === lap.year) months[m.month - 1] = m[sport];
      }
      return { ...lap, months };
    });
  }, [archive, firstYear, year, sport]);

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
  const years = goalYears((prs?.efforts ?? []).map((e) => ({ race_date: e.race_date ?? null })));
  const isEmpty = archive != null && archive.total_activities === 0;
  const targetsLabel = years ? `${years} targets` : "Targets";

  const blocks: Record<BlockId, ReactNode> = {
    week: <ThisWeek activities={activities} plan={plan} />,
    twelve: <TwelveWeeks activities={activities} />,
    goals: prs ? (
      <>
        <div className="band-head">
          <h2>Three times to beat{years ? ` in ${years}` : ""}</h2>
          <Link to="/kpis">{targetsLabel}</Link>
        </div>
        <ul className="goal-list">
          {prs.efforts.map((e) => (
            <Goal key={e.label} effort={e} />
          ))}
        </ul>
      </>
    ) : null,
    latest: (
      <>
        <div className="band-head">
          <h2>Latest</h2>
          <Link to="/activities">All activities</Link>
        </div>
        <div style={{ borderTop: "1.5px solid var(--ink)" }}>
          {activities.slice(0, 6).map((a) => (
            <RunRow key={a.id} activity={a} max={longest} showMonth />
          ))}
        </div>
      </>
    ),
    beats:
      efficiency.points.length > 3 ? (
        <>
          <div className="band-head">
            <div>
              <h2>
                {change == null || Math.abs(change) < 3
                  ? "Aerobic efficiency"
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
        </>
      ) : null,
    archive: archive ? (
      <>
        <div className="band-head">
          <div>
            <h2>
              {formatDistanceWhole(archive.total_distance_m)} since{" "}
              {firstYear}
            </h2>
            <p className="soft">
              {archive.total_activities.toLocaleString()} activities, every month on one
              scale.
            </p>
          </div>
        </div>
        {filtered.error ? (
          <Problem message={filtered.error} onRetry={filtered.reload} />
        ) : filtered.loading && sport ? (
          <div aria-busy="true" aria-label="Loading archive">
            <Skeleton shape="block" height={280} />
          </div>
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
      </>
    ) : null,
  };

  return (
    <>
      <section className="field" aria-label="Season">
        <div className="wrap season">
          <div className="season-text">
            <h1>{isEmpty ? "Start here" : "Overview"}</h1>
            <p className="lede">{LENS_COPY[lens]}</p>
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
              <button
                type="button"
                className="copy-link"
                onClick={() => void copyLink()}
                aria-label={copied ? "Copied" : "Copy link"}
                title={copied ? "Copied" : "Copy link"}
              >
                <span data-active={copied ? "false" : "true"}>Copy link</span>
                <span data-active={copied ? "true" : "false"} aria-hidden={!copied}>
                  Copied
                </span>
              </button>
            </div>
            <div className="lenses">
              <Choice label="Spikes show" options={LENSES} value={lens} onChange={(v) => setParam("show", v === "distance" ? null : v)} />
              <Choice label="Sport" options={SPORTS} value={sport} onChange={(v) => setParam("sport", v || null)} />
            </div>
            {heat.data ? (
              <p className="num">
                {heat.data.current.year === thisYear && heat.data.current.current_streak > 1
                  ? `${heat.data.current.current_streak} days in a row now. `
                  : ""}
                Longest streak {heat.data.current.longest_streak} {heat.data.current.longest_streak === 1 ? "day" : "days"}.
              </p>
            ) : heat.loading ? (
              <Skeleton shape="text" width="12em" height="1.25rem" />
            ) : null}
          </div>
          {heat.data ? (
            <YearTrack
              heatmap={heat.data.current}
              previous={heat.data.previous}
              lens={lens}
              laps={laps}
              onYear={showYear}
            />
          ) : (
            <div style={{ aspectRatio: "1 / 0.58" }} aria-busy="true" aria-label="Loading year track">
              <Skeleton shape="block" height="100%" style={{ minHeight: 220 }} />
            </div>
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

        {base.loading && !base.data ? <OverviewSkeleton /> : null}
        {base.data && !isEmpty ? <OverviewGrid blocks={blocks} onError={(text) => setToast({ text, tone: "bad" })} /> : null}
      </div>
      <Toast toast={toast} onClose={closeToast} />
    </>
  );
}
