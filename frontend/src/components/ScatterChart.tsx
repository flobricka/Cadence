interface ScatterPoint {
  x: number;
  y: number;
  label: string;
}

interface ScatterChartProps {
  points: ScatterPoint[];
  xLabel: string;
  yLabel: string;
  ariaLabel: string;
}

export function ScatterChart({ points, xLabel, yLabel, ariaLabel }: ScatterChartProps) {
  const width = 640;
  const height = 220;
  const pad = 28;

  if (points.length === 0) {
    return <p className="muted">Not enough pace/HR pairs yet.</p>;
  }

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = maxX - minX || 1;
  const spanY = maxY - minY || 1;

  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel}>
      <line className="chart-grid" x1={pad} x2={width - pad} y1={height - pad} y2={height - pad} />
      <line className="chart-grid" x1={pad} x2={pad} y1={pad} y2={height - pad} />
      <text x={width / 2} y={height - 6} textAnchor="middle" fill="var(--text-secondary)" fontSize="11">
        {xLabel}
      </text>
      <text
        x={12}
        y={height / 2}
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="11"
        transform={`rotate(-90 12 ${height / 2})`}
      >
        {yLabel}
      </text>
      {points.map((p, i) => {
        const cx = pad + ((p.x - minX) / spanX) * (width - pad * 2);
        // Faster pace (lower s/km) should appear higher if x is pace — keep raw mapping
        const cy = pad + (1 - (p.y - minY) / spanY) * (height - pad * 2);
        return (
          <circle key={i} cx={cx} cy={cy} r={3.5} fill="var(--mark-strength)">
            <title>{p.label}</title>
          </circle>
        );
      })}
    </svg>
  );
}
