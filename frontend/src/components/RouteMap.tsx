import { useMemo } from "react";

import type { ActivityStream } from "../api/types";

interface RouteMapProps {
  stream: ActivityStream | null | undefined;
}

export function RouteMap({ stream }: RouteMapProps) {
  const path = useMemo(() => {
    const lat = stream?.series?.lat ?? [];
    const lon = stream?.series?.lon ?? [];
    const points: Array<[number, number]> = [];
    for (let i = 0; i < Math.min(lat.length, lon.length); i += 1) {
      const y = lat[i];
      const x = lon[i];
      if (y == null || x == null || !Number.isFinite(y) || !Number.isFinite(x)) continue;
      points.push([x, y]);
    }
    if (points.length < 2) return null;

    const xs = points.map((p) => p[0]);
    const ys = points.map((p) => p[1]);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const width = 640;
    const height = 240;
    const pad = 16;
    const spanX = maxX - minX || 1;
    const spanY = maxY - minY || 1;
    const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);

    const d = points
      .map(([x, y], i) => {
        const px = pad + (x - minX) * scale + ((width - pad * 2) - spanX * scale) / 2;
        const py = pad + (maxY - y) * scale + ((height - pad * 2) - spanY * scale) / 2;
        return `${i === 0 ? "M" : "L"} ${px.toFixed(2)} ${py.toFixed(2)}`;
      })
      .join(" ");

    return { d, width, height };
  }, [stream]);

  if (!path) {
    return (
      <div className="route-map" role="img" aria-label="Route map unavailable">
        <div
          style={{
            minHeight: 220,
            display: "grid",
            placeItems: "center",
            color: "var(--text-secondary)",
          }}
        >
          No GPS track
        </div>
      </div>
    );
  }

  return (
    <svg
      className="route-map chart"
      viewBox={`0 0 ${path.width} ${path.height}`}
      role="img"
      aria-label="Activity GPS track"
    >
      <path d={path.d} />
    </svg>
  );
}
