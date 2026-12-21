import type { Effort } from "../api/types";
import { formatDuration, formatPace, formatPaceGap } from "../lib/format";

const TARGET_LABELS: Record<string, string> = {
  "5K": "Sub-19",
  "10K": "Sub-40",
  "Half Marathon": "Sub-1:30",
};

function progress(effort: Effort): number {
  if (effort.best_time_s == null || effort.target_time_s == null || effort.best_time_s <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(0.98, effort.target_time_s / effort.best_time_s));
}

interface TrackLanesProps {
  efforts: Effort[];
}

export function TrackLanes({ efforts }: TrackLanesProps) {
  const lanes = efforts.filter((e) =>
    ["5K", "10K", "Half Marathon"].includes(e.label),
  );

  return (
    <div className="stack" aria-label="Race progress lanes">
      {lanes.map((effort) => {
        const pct = progress(effort);
        const short = effort.label === "Half Marathon" ? "Half" : effort.label;
        return (
          <div className="track-lane" key={effort.label}>
            <strong>{short}</strong>
            <div className="track-rail" role="img" aria-label={`${short} progress toward 2027 target`}>
              <span className="fill" style={{ width: `${pct * 100}%` }} />
              <span className="runner" style={{ left: `${pct * 100}%` }} />
              <span className="finish" aria-hidden="true" />
            </div>
            <div className="track-lane-meta">
              <div className="metric" style={{ fontWeight: 600 }}>
                {TARGET_LABELS[effort.label] ?? "Target"}
              </div>
              <div className="metric track-lane-gap" style={{ fontSize: "0.8125rem", opacity: 0.85 }}>
                {effort.target_time_s != null
                  ? formatPace(effort.target_time_s / ((effort.distance_m ?? 5000) / 1000))
                  : "—"}
              </div>
              <div className="metric track-lane-gap" style={{ fontSize: "0.8125rem", opacity: 0.85 }}>
                {effort.best_time_s != null
                  ? `${formatDuration(effort.best_time_s)} · ${formatPaceGap(effort.pace_gap_s_per_km)}`
                  : "No record yet"}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
