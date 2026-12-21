import { useMemo, useState } from "react";

import type { ActivityStream } from "../api/types";
import { formatDuration, formatPace } from "../lib/format";

interface StreamChartProps {
  stream: ActivityStream | null | undefined;
}

function finiteValues(values: Array<number | null | undefined> | undefined): number[] {
  if (!values) return [];
  return values.filter((v): v is number => typeof v === "number" && Number.isFinite(v));
}

function pathFrom(
  values: Array<number | null | undefined>,
  width: number,
  height: number,
  padY: number,
  invert = false,
): { d: string; min: number; max: number } {
  const finite = finiteValues(values);
  if (finite.length === 0) return { d: "", min: 0, max: 1 };
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  const range = max - min || 1;
  const usable = height - padY * 2;
  const step = values.length > 1 ? width / (values.length - 1) : width;

  let d = "";
  values.forEach((raw, i) => {
    if (raw == null || !Number.isFinite(raw)) return;
    const x = i * step;
    const norm = (raw - min) / range;
    const y = invert
      ? padY + norm * usable
      : padY + (1 - norm) * usable;
    d += d ? ` L ${x.toFixed(2)} ${y.toFixed(2)}` : `M ${x.toFixed(2)} ${y.toFixed(2)}`;
  });
  return { d, min, max };
}

export function StreamChart({ stream }: StreamChartProps) {
  const width = 960;
  const height = 220;
  const padY = 16;
  const [index, setIndex] = useState<number | null>(null);

  const series = stream?.series;
  const pace = useMemo(() => series?.pace ?? [], [series?.pace]);
  const hr = useMemo(() => series?.hr ?? [], [series?.hr]);
  const altitude = useMemo(() => series?.altitude ?? [], [series?.altitude]);
  const n = Math.max(pace.length, hr.length, altitude.length);

  const charts = useMemo(() => {
    return {
      pace: pathFrom(pace, width, height, padY, true),
      hr: pathFrom(hr, width, height, padY, false),
      elev: pathFrom(altitude, width, height, padY, false),
    };
  }, [pace, hr, altitude]);

  if (!stream?.series || n === 0) {
    return <p className="muted">No stream data for this activity.</p>;
  }

  const x = index == null || n <= 1 ? null : (index / (n - 1)) * width;
  const paceValue = index != null ? pace[index] : null;
  const hrValue = index != null ? hr[index] : null;
  const elevValue = index != null ? altitude[index] : null;

  function setFromClientX(clientX: number, rect: DOMRect) {
    if (n <= 1) return;
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    setIndex(Math.round(ratio * (n - 1)));
  }

  return (
    <div className="stack">
      <svg
        className="chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Pace, heart rate, and elevation streams"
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
        onClick={(e) => setFromClientX(e.clientX, e.currentTarget.getBoundingClientRect())}
      >
        {[0.25, 0.5, 0.75].map((g) => (
          <line
            key={g}
            className="chart-grid"
            x1={0}
            x2={width}
            y1={padY + g * (height - padY * 2)}
            y2={padY + g * (height - padY * 2)}
          />
        ))}
        {charts.elev.d ? <path className="chart-line-elev" d={`${charts.elev.d} L ${width} ${height - padY} L 0 ${height - padY} Z`} /> : null}
        {charts.pace.d ? <path className="chart-line-pace" d={charts.pace.d} /> : null}
        {charts.hr.d ? <path className="chart-line-hr" d={charts.hr.d} /> : null}
        {x != null ? (
          <line className="chart-crosshair" x1={x} x2={x} y1={0} y2={height} />
        ) : null}
      </svg>
      <div className="row-between">
        <p className="muted metric">
          <span style={{ color: "var(--mark-run)" }}>Pace</span>
          {" · "}
          <span style={{ color: "var(--mark-cycle)" }}>HR</span>
          {" · "}
          <span style={{ color: "var(--mark-strength)" }}>Elevation</span>
        </p>
        <p className="metric muted" aria-live="polite">
          {index == null
            ? "Hover or use arrow keys"
            : [
                paceValue != null ? formatPace(paceValue) : null,
                hrValue != null ? `${Math.round(hrValue)} bpm` : null,
                elevValue != null ? `${elevValue.toFixed(0)} m` : null,
                `t=${formatDuration(index)}`,
              ]
                .filter(Boolean)
                .join(" · ")}
        </p>
      </div>
    </div>
  );
}
