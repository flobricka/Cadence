import { useMemo, useState } from "react";

import type { ActivityStream } from "../api/types";
import { formatDuration, formatPace } from "../lib/format";

interface StreamChartProps {
  stream: ActivityStream | null | undefined;
  avgPace?: number | null;
}

function finiteValues(values: Array<number | null | undefined> | undefined): number[] {
  if (!values) return [];
  return values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

export function StreamChart({ stream, avgPace }: StreamChartProps) {
  const width = 960;
  const height = 240;
  const padY = 20;
  const [index, setIndex] = useState<number | null>(null);

  const series = stream?.series;
  const pace = useMemo(() => series?.pace ?? [], [series?.pace]);
  const hr = useMemo(() => series?.hr ?? [], [series?.hr]);
  const n = Math.max(pace.length, hr.length);

  const avg =
    avgPace ??
    (() => {
      const vals = finiteValues(pace);
      return vals.length ? vals.reduce((s, v) => s + v, 0) / vals.length : null;
    })();

  const charts = useMemo(() => {
    const paceVals = finiteValues(pace);
    const hrVals = finiteValues(hr);
    const paceMaxDev = Math.max(
      1,
      ...paceVals.map((v) => Math.abs(v - (avg ?? v))),
    );
    const hrMin = Math.min(...hrVals, 90);
    const hrMax = Math.max(...hrVals, 190);
    const hrRange = hrMax - hrMin || 1;
    const step = n > 1 ? width / (n - 1) : width;

    let paceD = "";
    pace.forEach((raw, i) => {
      if (raw == null || !Number.isFinite(raw) || avg == null) return;
      const x = i * step;
      const mid = height / 2;
      const y = mid - ((avg - raw) / paceMaxDev) * (mid - padY);
      paceD += paceD ? ` L ${x.toFixed(2)} ${y.toFixed(2)}` : `M ${x.toFixed(2)} ${y.toFixed(2)}`;
    });

    let hrD = "";
    hr.forEach((raw, i) => {
      if (raw == null || !Number.isFinite(raw)) return;
      const x = i * step;
      const y = padY + (1 - (raw - hrMin) / hrRange) * (height - padY * 2);
      hrD += hrD ? ` L ${x.toFixed(2)} ${y.toFixed(2)}` : `M ${x.toFixed(2)} ${y.toFixed(2)}`;
    });

    return { paceD, hrD, hrMin, hrMax, paceMaxDev };
  }, [pace, hr, avg, n]);

  if (!stream?.series || n === 0) {
    return <p className="muted">No stream data for this activity.</p>;
  }

  const x = index == null || n <= 1 ? null : (index / (n - 1)) * width;

  function setFromClientX(clientX: number, rect: DOMRect) {
    if (n <= 1) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    setIndex(Math.round(ratio * (n - 1)));
  }

  const zones = [
    { y0: 0.15, y1: 0.35, fill: "var(--zone-2)" },
    { y0: 0.35, y1: 0.55, fill: "var(--zone-3)" },
    { y0: 0.55, y1: 0.75, fill: "var(--zone-4)" },
    { y0: 0.75, y1: 0.95, fill: "var(--zone-5)" },
  ];

  return (
    <div className="stack">
      <svg
        className="chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Diverging pace around average with heart-rate overlay"
        tabIndex={0}
        onKeyDown={(e) => {
          if (n <= 1) return;
          if (e.key === "ArrowRight") {
            e.preventDefault();
            setIndex((prev) => Math.min(n - 1, (prev ?? -1) + 1));
          }
          if (e.key === "ArrowLeft") {
            e.preventDefault();
            setIndex((prev) => Math.max(0, (prev ?? n) - 1));
          }
        }}
        onMouseMove={(e) => setFromClientX(e.clientX, e.currentTarget.getBoundingClientRect())}
        onMouseLeave={() => setIndex(null)}
      >
        {zones.map((z) => (
          <rect
            key={z.y0}
            x={0}
            y={padY + z.y0 * (height - padY * 2)}
            width={width}
            height={(z.y1 - z.y0) * (height - padY * 2)}
            fill={z.fill}
          />
        ))}
        <line
          x1={0}
          x2={width}
          y1={height / 2}
          y2={height / 2}
          stroke="color-mix(in srgb, currentColor 35%, transparent)"
          strokeDasharray="4 4"
        />
        {charts.paceD ? (
          <path d={charts.paceD} fill="none" stroke="var(--mark-run)" strokeWidth={2} />
        ) : null}
        {charts.hrD ? (
          <path d={charts.hrD} fill="none" stroke="var(--mark-cycle)" strokeWidth={1.75} />
        ) : null}
        {x != null ? <line className="chart-crosshair" x1={x} x2={x} y1={0} y2={height} /> : null}
      </svg>
      <div className="row-between">
        <p className="muted metric">
          Faster above average in orange-red · HR over Z2–Z5 bands
        </p>
        <p className="metric muted" aria-live="polite">
          {index == null
            ? `Avg pace ${formatPace(avg)}`
            : [
                pace[index] != null ? formatPace(pace[index]) : null,
                hr[index] != null ? `${Math.round(hr[index] as number)} bpm` : null,
                `t=${formatDuration(index)}`,
              ]
                .filter(Boolean)
                .join(" · ")}
        </p>
      </div>
    </div>
  );
}
