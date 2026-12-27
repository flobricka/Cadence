import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { api } from "../api/client";
import type { ActivitySummary } from "../api/types";
import { Empty, Problem, Skeleton } from "../components/Feedback";
import { RunRow } from "../components/RunRow";
import { formatDistance } from "../lib/format";

const PAGE_SIZE = 50;
const SPORTS = [
  { value: "", label: "All" },
  { value: "running", label: "Running" },
  { value: "trail_running", label: "Trail" },
  { value: "cycling", label: "Cycling" },
  { value: "strength", label: "Strength" },
];
const monthLabel = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });

export function ActivityListPage() {
  const [params, setParams] = useSearchParams();
  const sport = params.get("sport") ?? "";
  const [items, setItems] = useState<ActivitySummary[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .listActivities({ page, page_size: PAGE_SIZE, sport: sport || undefined })
      .then((data) => {
        if (cancelled) return;
        setTotal(data.total);
        setItems((prev) => {
          if (page === 1) return data.items;
          // A sync between pages can shift rows; never list one twice.
          const seen = new Set(prev.map((a) => a.id));
          return [...prev, ...data.items.filter((a) => !seen.has(a.id))];
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load activities.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [page, sport, attempt]);

  const groups = useMemo(() => {
    const out: Array<{ key: string; label: string; items: ActivitySummary[] }> = [];
    for (const a of items) {
      const when = new Date(a.start_time);
      const key = `${when.getFullYear()}-${when.getMonth()}`;
      const last = out.at(-1);
      if (last?.key === key) last.items.push(a);
      else out.push({ key, label: monthLabel.format(when), items: [a] });
    }
    return out;
  }, [items]);

  const max = Math.max(1, ...items.map((a) => a.distance_m ?? 0));
  const allLoaded = total != null && page * PAGE_SIZE >= total;

  function choose(value: string) {
    setPage(1);
    setParams(value ? { sport: value } : {}, { replace: true });
  }

  return (
    <>
      <section className="field" aria-label="Activities">
        <div className="wrap">
          <h1>
            {total == null ? "Activities" : `${total.toLocaleString()} ${total === 1 ? "activity" : "activities"}`}
          </h1>
          <div className="filters">
            <div className="choice" role="group" aria-label="Sport">
              {SPORTS.map((s) => (
                <button
                  key={s.value}
                  type="button"
                  aria-pressed={sport === s.value}
                  onClick={() => choose(s.value)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      <div className="wrap band" aria-busy={loading}>
        {loading && items.length === 0 && !error ? (
          <section className="month-group" aria-label="Loading activities" aria-hidden="false">
            <div className="month-head">
              <Skeleton shape="text" height="1.75rem" width="9em" />
              <Skeleton shape="text" height="1rem" width="8em" />
            </div>
            {Array.from({ length: 6 }, (_, i) => (
              <div className="run-row" key={i} aria-hidden="true">
                <Skeleton shape="text" height="1.5rem" width="2.5rem" />
                <Skeleton shape="text" height="1.1rem" width="70%" />
                <Skeleton shape="text" height="1rem" width="4em" />
                <Skeleton shape="text" height="1rem" width="3.5em" className="hide-s" />
                <Skeleton shape="text" height="1rem" width="3em" className="hide-s" />
                <Skeleton shape="text" height="1rem" width="3.5em" className="hide-s" />
              </div>
            ))}
          </section>
        ) : null}
        {groups.map((group, i) => {
          const km = group.items.reduce((s, a) => s + (a.distance_m ?? 0), 0);
          // The last month on screen may continue on the next page.
          const complete = allLoaded || i < groups.length - 1;
          return (
            <section className="month-group" key={group.key} aria-label={group.label}>
              <div className="month-head">
                <h2>{group.label}</h2>
                {complete ? (
                  <p className="num">
                    {km > 0 ? `${formatDistance(km)} in ` : ""}
                    {group.items.length.toLocaleString()} {group.items.length === 1 ? "activity" : "activities"}
                  </p>
                ) : null}
              </div>
              {group.items.map((a) => (
                <RunRow key={a.id} activity={a} max={max} />
              ))}
            </section>
          );
        })}

        {error ? <Problem message={error} onRetry={() => setAttempt((n) => n + 1)} /> : null}

        {!loading && !error && items.length === 0 ? (
          sport ? (
            <Empty
              title="Nothing in this sport yet"
              action={
                <button type="button" className="btn" onClick={() => choose("")}>
                  Show all sports
                </button>
              }
            >
              Try another sport, or go back to the full list.
            </Empty>
          ) : (
            <Empty
              title="No activities yet"
              action={
                <Link className="btn btn-primary" to="/sync">
                  Add activities
                </Link>
              }
            >
              Connect Garmin, or import a CSV or FIT file.
            </Empty>
          )
        ) : null}

        {!allLoaded && items.length > 0 && !error ? (
          <div className="more">
            <button type="button" className="btn" disabled={loading} onClick={() => setPage((p) => p + 1)}>
              {loading ? "Loading…" : "Show older"}
            </button>
            <span className="soft num">
              {items.length.toLocaleString()} of {total?.toLocaleString()}
            </span>
          </div>
        ) : null}
      </div>
    </>
  );
}
