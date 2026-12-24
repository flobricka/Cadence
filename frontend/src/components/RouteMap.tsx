import { useMemo } from "react";

import type { RunSample } from "../lib/runStream";
import { toUnit, unitMetres } from "../lib/units";
import { useWidth } from "../lib/useSize";

interface RouteMapProps {
  samples: RunSample[];
  /** Sample under the cursor. */
  index: number;
  playing: boolean;
  /** Steps a minute at the cursor; the dot beats once for each two steps. */
  cadence: number | null;
  /** Metres the ghost has covered, when racing one. */
  ghostAt?: number | null;
}

interface Dot {
  x: number;
  y: number;
}

export function RouteMap({ samples, index, playing, cadence, ghostAt = null }: RouteMapProps) {
  const { ref, width } = useWidth<HTMLDivElement>(620);
  const height = Math.round(Math.min(460, Math.max(240, width * 0.72)));

  const route = useMemo(() => {
    const fixes = samples.filter((s) => s.lat != null && s.lon != null) as Array<
      RunSample & { lat: number; lon: number }
    >;
    if (fixes.length < 2) return null;
    const lats = fixes.map((s) => s.lat);
    const lons = fixes.map((s) => s.lon);
    const [south, north] = [Math.min(...lats), Math.max(...lats)];
    const [west, east] = [Math.min(...lons), Math.max(...lons)];
    // A degree of longitude shrinks with latitude; without this, routes look squashed.
    const squeeze = Math.cos((((south + north) / 2) * Math.PI) / 180);
    const pad = 26;
    const spanX = (east - west) * squeeze || 1e-6;
    const spanY = north - south || 1e-6;
    const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);
    const place = (lat: number, lon: number): Dot => ({
      x: width / 2 + (lon - (west + east) / 2) * squeeze * scale,
      y: height / 2 - (lat - (south + north) / 2) * scale,
    });
    let last: Dot = place(fixes[0]!.lat, fixes[0]!.lon);
    const dots = samples.map((s) => {
      if (s.lat != null && s.lon != null) last = place(s.lat, s.lon);
      return last;
    });
    const total = samples.at(-1)?.d ?? 0;
    const step = (toUnit(total) > 25 ? 5 : toUnit(total) > 12 ? 2 : 1) * unitMetres();
    const marks: Array<{ n: number; dot: Dot }> = [];
    let next = step;
    samples.forEach((s, i) => {
      if (s.d >= next && next < total - step * 0.4) {
        marks.push({ n: Math.round(toUnit(next)), dot: dots[i]! });
        next += step;
      }
    });
    return { dots, marks };
  }, [samples, width, height]);

  const line = (dots: Dot[]) =>
    dots.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("");
  const full = useMemo(() => (route ? line(route.dots) : ""), [route]);

  if (!route) return null;
  const here = route.dots[Math.min(index, route.dots.length - 1)]!;
  const start = route.dots[0]!;
  let ghost: Dot | null = null;
  if (ghostAt != null) {
    // The ghost runs my route, a step to the side so neither hides the other.
    let i = samples.findIndex((s) => s.d >= ghostAt);
    if (i < 0) i = samples.length - 1;
    const p = route.dots[i]!;
    const a = route.dots[Math.max(0, i - 6)]!;
    const b = route.dots[Math.min(route.dots.length - 1, i + 6)]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    ghost = { x: p.x - ((b.y - a.y) / len) * 13, y: p.y + ((b.x - a.x) / len) * 13 };
  }

  return (
    <div className="route" ref={ref}>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        height={height}
        role="img"
        aria-label="Route, with a marker at the current point of the run"
      >
        <g fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d={full} stroke="var(--track)" strokeWidth={13} />
          <path d={full} stroke="var(--track-line)" strokeWidth={1.5} />
          {index > 0 ? (
            <path d={line(route.dots.slice(0, index + 1))} stroke="var(--mark-run)" strokeWidth={7} />
          ) : null}
        </g>
        {route.marks.map((m) => (
          <g key={m.n}>
            <circle cx={m.dot.x} cy={m.dot.y} r={11} fill="var(--track-line)" />
            <text
              x={m.dot.x}
              y={m.dot.y}
              fill="#12263a"
              fontSize={12}
              fontWeight={650}
              textAnchor="middle"
              dominantBaseline="central"
            >
              {m.n}
            </text>
          </g>
        ))}
        <circle cx={start.x} cy={start.y} r={7} fill="var(--target)" stroke="#12263a" strokeWidth={3} />
        {ghost ? (
          <circle
            cx={ghost.x}
            cy={ghost.y}
            r={9}
            fill="var(--track-line)"
            stroke="#12263a"
            strokeWidth={2.5}
            strokeDasharray="4 3"
          />
        ) : null}
        {playing ? (
          <circle
            className="route-dot"
            cx={here.x}
            cy={here.y}
            r={9}
            fill="var(--mark-run)"
            style={cadence ? { animationDuration: `${(120 / cadence).toFixed(3)}s` } : undefined}
          />
        ) : null}
        <circle cx={here.x} cy={here.y} r={10} fill="var(--mark-run)" stroke="#fff" strokeWidth={3} />
      </svg>
    </div>
  );
}
