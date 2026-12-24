import { useState } from "react";

import type { ActivitySummary } from "../api/types";
import { weeklyVolumePace } from "../lib/analytics";
import { distanceNumber, formatDistance } from "../lib/format";
import { currentUnit } from "../lib/units";

const short = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

export function TwelveWeeks({ activities }: { activities: ActivitySummary[] }) {
  const weeks = weeklyVolumePace(activities, 12);
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...weeks.map((w) => w.km));
  const full = weeks.slice(0, -1);
  const average = full.reduce((s, w) => s + w.km, 0) / Math.max(1, full.length);
  const shown = active != null ? weeks[active] : undefined;

  return (
    <div>
      <div className="band-head">
        <h2>{formatDistance(average * 1000)} in an average week</h2>
      </div>
      <div className="bars12" role="img" aria-label={`Weekly distance for the last 12 weeks: ${weeks.map((w) => distanceNumber(w.km * 1000, 0)).join(", ")} ${currentUnit()}`} onPointerLeave={() => setActive(null)}>
        {weeks.map((w, i) => (
          <div
            key={w.weekStart}
            data-on={active == null ? i === weeks.length - 1 : i === active}
            onPointerEnter={() => setActive(i)}
          >
            <i style={{ height: `${(w.km / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <p className="bars12-axis num">
        {shown ? (
          <span>
            Week of {short.format(new Date(shown.weekStart))}: {formatDistance(shown.km * 1000)}
          </span>
        ) : (
          <>
            <span className="soft">{weeks[0] ? short.format(new Date(weeks[0].weekStart)) : ""}</span>
            <span>This week</span>
          </>
        )}
      </p>
    </div>
  );
}
