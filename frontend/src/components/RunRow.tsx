import { Link } from "react-router-dom";

import type { ActivitySummary } from "../api/types";
import { formatDuration, formatDistance, formatPace, markForSport, sportLabel } from "../lib/format";

const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" });
const month = new Intl.DateTimeFormat(undefined, { month: "short" });

interface RunRowProps {
  activity: ActivitySummary;
  /** Longest distance in the list, so bars share one scale. */
  max: number;
  showMonth?: boolean;
}

export function RunRow({ activity: a, max, showMonth = false }: RunRowProps) {
  const when = new Date(a.start_time);
  const hasDistance = a.distance_m != null && a.distance_m > 0;
  return (
    <Link className="run-row" to={`/activities/${a.id}`}>
      <span className="run-date">
        <b>{when.getDate()}</b>{" "}
        <span className="soft small">{showMonth ? month.format(when) : weekday.format(when)}</span>
      </span>
      <span className="run-name">
        <strong>{a.title ?? `Activity ${a.id}`}</strong>
        {a.sport === "running" ? null : (
          <span className="soft small">{sportLabel(a.sport)}</span>
        )}
      </span>
      <span className="run-dist num">
        {hasDistance ? (
          <>
            <i
              aria-hidden="true"
              style={{
                width: `calc(${((a.distance_m ?? 0) / max) * 100}% - 74px * ${((a.distance_m ?? 0) / max).toFixed(3)})`,
                background: markForSport(a.sport),
              }}
            />
            {formatDistance(a.distance_m)}
          </>
        ) : (
          <span className="soft">{formatDuration(a.duration_s)}</span>
        )}
      </span>
      <span className="num run-pace">{formatPace(a.avg_pace_s_per_km)}</span>
      <span className="num run-extra">{hasDistance ? formatDuration(a.duration_s) : ""}</span>
      <span className="num soft run-extra">{a.avg_hr != null ? `${Math.round(a.avg_hr)} bpm` : ""}</span>
    </Link>
  );
}
