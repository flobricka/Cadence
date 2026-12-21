import { useMemo } from "react";

import type { ActivityStream } from "../api/types";

interface RouteMapProps {
  stream: ActivityStream | null | undefined;
}

export function RouteMap({ stream }: RouteMapProps) {
  const path = useMemo(() => {
    const lat = stream?.series?.lat ?? [];
    const lon = stream?.series?.lon ?? [];
    const distance = stream?.series?.distance ?? [];
    const points: Array<[number, number, number]> = [];
    for (let i = 0; i < Math.min(lat.length, lon.length); i += 1) {
      const y = lat[i];
      const x = lon[i];
      if (y == null || x == null || !Number.isFinite(y) || !Number.isFinite(x)) continue;
      points.push([x, y, typeof distance[i] === "number" ? (distance[i] as number) : i]);
    }
    if (points.length < 2) return null;

    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const width = 640;
    const height = 280;
    const pad = 24;
    const spanX = maxX - minX || 1;
    const spanY = maxY - minY || 1;
    const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);

    const projected = points.map(([x, y, d]) => {
      const px = pad + (x - minX) * scale + ((width - pad * 2) - spanX * scale) / 2;
      const py = pad + (maxY - y) * scale + ((height - pad * 2) - spanY * scale) / 2;
      return { px, py, d };
    });

    const dAttr = projected
      .map((p, i) => `${i === 0 ? "M" : "L"} ${p.px.toFixed(2)} ${p.py.toFixed(2)}`)
      .join(" ");

    const totalM = projected[projected.length - 1]?.d ?? 0;
    const markers: Array<{ km: number; x: number; y: number }> = [];
    for (const km of [5, 10, 15, 20, 25, 30, 35, 40]) {
      const target = km * 1000;
      if (target > totalM) break;
      let best = projected[0];
      let bestDiff = Infinity;
      for (const p of projected) {
        const diff = Math.abs(p.d - target);
        if (diff < bestDiff) {
          best = p;
          bestDiff = diff;
        }
      }
      if (best) markers.push({ km, x: best.px, y: best.py });
    }

    return { d: dAttr, width, height, markers, start: projected[0], end: projected[projected.length - 1] };
  }, [stream]);

  if (!path) {
    return (
      <div
        className="route-map"
        role="img"
        aria-label="Indoor or treadmill — no GPS track"
        style={{ display: "grid", placeItems: "center", color: "var(--hero-activity-ink)" }}
      >
        <div style={{ textAlign: "center", padding: "1.5rem" }}>
          <div className="pill" style={{ margin: "0 auto 0.75rem" }}>
            Indoor / treadmill
          </div>
          <p style={{ opacity: 0.8 }}>No GPS</p>
        </div>
      </div>
    );
  }

  return (
    <svg
      className="route-map chart"
      viewBox={`0 0 ${path.width} ${path.height}`}
      role="img"
      aria-label="Activity GPS track with kilometre markers"
    >
      <path className="track" d={path.d} />
      {path.markers.map((m) => (
        <g key={m.km}>
          <circle cx={m.x} cy={m.y} r={8} fill="#103730" stroke="#8CE3C0" strokeWidth={2} />
          <text
            x={m.x}
            y={m.y + 3}
            textAnchor="middle"
            fill="#8CE3C0"
            fontSize="9"
            fontWeight={700}
          >
            {m.km}
          </text>
        </g>
      ))}
      {path.start && path.end ? (
        <foreignObject x={16} y={16} width={140} height={36}>
          <div className="pill pill-light" style={{ fontSize: "0.75rem" }}>
            Start, finish
          </div>
        </foreignObject>
      ) : null}
    </svg>
  );
}
