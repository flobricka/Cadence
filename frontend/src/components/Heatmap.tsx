import { useMemo, useState } from "react";

import type { DaySquare } from "../api/types";
import { formatDuration, formatKm } from "../lib/format";

interface HeatmapProps {
  year: number;
  days: DaySquare[];
}

function levelForDistance(distanceM: number, max: number): number {
  if (distanceM <= 0 || max <= 0) return 0;
  const ratio = distanceM / max;
  if (ratio < 0.2) return 1;
  if (ratio < 0.4) return 2;
  if (ratio < 0.7) return 3;
  return 4;
}

export function Heatmap({ year, days }: HeatmapProps) {
  const [active, setActive] = useState<DaySquare | null>(null);

  const { cells, maxDistance } = useMemo(() => {
    const byDay = new Map(days.map((d) => [d.day, d]));
    const maxDistance = Math.max(0, ...days.map((d) => d.distance_m));
    const jan1 = new Date(Date.UTC(year, 0, 1));
    const startOffset = (jan1.getUTCDay() + 6) % 7; // Monday-first
    const isLeap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const yearDays = isLeap ? 366 : 365;
    const totalCells = startOffset + yearDays;
    const weeks = Math.ceil(totalCells / 7);

    const cells: Array<DaySquare | null> = [];
    for (let week = 0; week < weeks; week += 1) {
      for (let dow = 0; dow < 7; dow += 1) {
        const index = week * 7 + dow - startOffset;
        if (index < 0 || index >= yearDays) {
          cells.push(null);
          continue;
        }
        const date = new Date(Date.UTC(year, 0, 1 + index));
        const key = date.toISOString().slice(0, 10);
        cells.push(byDay.get(key) ?? { day: key, distance_m: 0, duration_s: 0, count: 0 });
      }
    }
    return { cells, maxDistance };
  }, [days, year]);

  return (
    <div className="stack">
      <div
        className="heatmap"
        role="grid"
        aria-label={`Training heatmap for ${year}`}
        onMouseLeave={() => setActive(null)}
      >
        {cells.map((cell, idx) => {
          if (!cell) {
            return <div key={`empty-${idx}`} className="heatmap-cell" aria-hidden="true" />;
          }
          const level = levelForDistance(cell.distance_m, maxDistance);
          return (
            <button
              key={cell.day}
              type="button"
              className="heatmap-cell"
              data-level={level}
              aria-label={`${cell.day}: ${cell.count} activities, ${formatKm(cell.distance_m)}`}
              title={`${cell.day} · ${cell.count} · ${formatKm(cell.distance_m)}`}
              onFocus={() => setActive(cell)}
              onMouseEnter={() => setActive(cell)}
            />
          );
        })}
      </div>
      <p className="muted metric" aria-live="polite">
        {active
          ? `${active.day} · ${active.count} activit${active.count === 1 ? "y" : "ies"} · ${formatKm(active.distance_m)} · ${formatDuration(active.duration_s)}`
          : "Hover or focus a day for detail"}
      </p>
    </div>
  );
}
