import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { formatPace, formatPaceClock } from "../lib/format";
import { currentUnit, paceInUnit } from "../lib/units";
import { useWidth } from "../lib/useSize";

export interface EffortPoint {
  id: number;
  title: string;
  pace: number;
  hr: number;
  recent: boolean;
}

function ticks(min: number, max: number, step: number): number[] {
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max; v += step) out.push(v);
  return out;
}

/** Pace against heart rate. Faster is to the right, easier is lower. */
export function EffortPlot({ points }: { points: EffortPoint[] }) {
  const { ref, width } = useWidth<HTMLDivElement>(640);
  const [active, setActive] = useState<EffortPoint | null>(null);
  const navigate = useNavigate();
  const height = Math.round(Math.max(260, Math.min(340, width * 0.5)));
  const pad = { l: 40, r: 10, t: 12, b: 48 };

  const paces = points.map((p) => p.pace);
  const hrs = points.map((p) => p.hr);
  const x0 = Math.max(...paces) + 8;
  const x1 = Math.min(...paces) - 8;
  const y0 = Math.min(...hrs) - 5;
  const y1 = Math.max(...hrs) + 5;
  const x = (pace: number) => pad.l + ((x0 - pace) / (x0 - x1)) * (width - pad.l - pad.r);
  const y = (hr: number) => pad.t + ((y1 - hr) / (y1 - y0)) * (height - pad.t - pad.b);
  const perUnit = paceInUnit(1);
  const paceStep = x0 - x1 > 150 || width < 420 ? 60 : 30;

  return (
    <div className="plot" ref={ref} onPointerLeave={() => setActive(null)}>
      <svg
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Average heart rate against pace for ${points.length} runs`}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - box.left) / box.width) * width;
          const py = ((e.clientY - box.top) / box.height) * height;
          let best: EffortPoint | null = null;
          let dist = 28 ** 2;
          for (const p of points) {
            const d = (x(p.pace) - px) ** 2 + (y(p.hr) - py) ** 2;
            if (d < dist) {
              best = p;
              dist = d;
            }
          }
          setActive(best);
        }}
        onClick={() => active && navigate(`/activities/${active.id}`)}
        style={{ cursor: active ? "pointer" : undefined }}
      >
        {ticks(y0, y1, 10).map((v) => (
          <g key={v}>
            <line className="grid-line" x1={pad.l} x2={width - pad.r} y1={y(v)} y2={y(v)} />
            <text className="axis" x={pad.l - 10} y={y(v)} textAnchor="end" dominantBaseline="central">
              {v}
            </text>
          </g>
        ))}
        {ticks(x1 * perUnit, x0 * perUnit, paceStep).map((n) => n / perUnit).map((v) => (
          <text key={v} className="axis" x={x(v)} y={height - pad.b + 20} textAnchor="middle">
            {formatPaceClock(v)}
          </text>
        ))}
        <text className="axis" x={width - pad.r} y={height - 6} textAnchor="end">
          Pace per {currentUnit()}, faster to the right
        </text>
        <text className="axis" x={pad.l + 6} y={pad.t + 6}>
          bpm
        </text>
        {[...points]
          .sort((a, b) => Number(a.recent) - Number(b.recent))
          .map((p) => (
            <circle
              key={p.id}
              cx={x(p.pace)}
              cy={y(p.hr)}
              r={active?.id === p.id ? 8 : 5.5}
              fill={p.recent ? "var(--mark-run)" : "var(--mark-other)"}
              stroke="var(--ground)"
              strokeWidth={1.5}
            />
          ))}
      </svg>
      {active ? (
        <div
          className="tip"
          style={{
            left: Math.min(x(active.pace) + 12, width - 200),
            top: Math.max(0, y(active.hr) - 62),
          }}
        >
          <strong>{active.title}</strong>
          <br />
          {formatPace(active.pace)}, {Math.round(active.hr)} bpm
        </div>
      ) : null}
    </div>
  );
}
