import type { MonthlySportKm } from "../lib/analytics";

interface StackedMonthChartProps {
  rows: MonthlySportKm[];
  ariaLabel: string;
}

export function StackedMonthChart({ rows, ariaLabel }: StackedMonthChartProps) {
  const width = 640;
  const height = 220;
  const padX = 8;
  const padY = 16;
  const totals = rows.map((r) => r.running + r.cycling + r.other);
  const max = Math.max(1, ...totals);
  const barW = rows.length > 0 ? (width - padX * 2) / rows.length : 1;

  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel}>
      <line
        className="chart-grid"
        x1={padX}
        x2={width - padX}
        y1={height - padY}
        y2={height - padY}
      />
      {rows.map((row, i) => {
        const x = padX + i * barW;
        let y = height - padY;
        const segments = [
          { v: row.running, c: "var(--mark-run)" },
          { v: row.cycling, c: "var(--mark-cycle)" },
          { v: row.other, c: "var(--mark-other)" },
        ];
        return (
          <g key={row.label}>
            {segments.map((seg) => {
              const h = (seg.v / max) * (height - padY * 2);
              y -= h;
              return (
                <rect
                  key={seg.c}
                  x={x + 0.4}
                  y={y}
                  width={Math.max(1, barW - 0.8)}
                  height={h}
                  fill={seg.c}
                >
                  <title>{`${row.label}: ${seg.v.toFixed(1)} km`}</title>
                </rect>
              );
            })}
          </g>
        );
      })}
    </svg>
  );
}
