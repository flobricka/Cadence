import type { YearMonthSeries } from "../lib/analytics";

interface RidgelineChartProps {
  series: YearMonthSeries[];
  currentYear: number;
  ariaLabel: string;
}

function areaPath(values: number[], width: number, height: number, baseline: number): string {
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const top = values
    .map((v, i) => {
      const x = i * step;
      const y = baseline - (v / max) * (height * 0.72);
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
  return `${top} L ${width} ${baseline} L 0 ${baseline} Z`;
}

function linePath(values: number[], width: number, height: number, baseline: number): string {
  const max = Math.max(1, ...values);
  const step = values.length > 1 ? width / (values.length - 1) : width;
  return values
    .map((v, i) => {
      const x = i * step;
      const y = baseline - (v / max) * (height * 0.72);
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");
}

export function RidgelineChart({ series, currentYear, ariaLabel }: RidgelineChartProps) {
  const width = 920;
  const rowH = 34;
  const height = Math.max(180, series.length * rowH + 24);
  const prior = series.filter((s) => s.year < currentYear);
  const current = series.find((s) => s.year === currentYear);

  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel}>
      {prior.map((s, idx) => {
        const baseline = 28 + idx * rowH;
        const fill =
          idx % 2 === 0
            ? "color-mix(in srgb, var(--ridge-prior) 55%, transparent)"
            : "color-mix(in srgb, var(--ridge-olive) 45%, transparent)";
        return (
          <g key={s.year}>
            <path d={areaPath(s.months, width, rowH, baseline)} fill={fill} />
            <text
              x={4}
              y={baseline - 10}
              className="chart-axis"
              fill="currentColor"
              fontSize="11"
              opacity={0.7}
            >
              {s.year}
            </text>
          </g>
        );
      })}
      {current ? (
        <g>
          <path
            d={linePath(current.months, width, rowH + 18, height - 18)}
            fill="none"
            stroke="var(--mark-today)"
            strokeWidth={2.75}
          />
          <circle
            cx={width}
            cy={(() => {
              const values = current.months;
              const max = Math.max(1, ...values);
              const last = values[values.length - 1] ?? 0;
              return height - 18 - (last / max) * ((rowH + 18) * 0.72);
            })()}
            r={5}
            fill="var(--mark-today)"
          />
          <text
            x={width - 8}
            y={height - 4}
            textAnchor="end"
            fill="var(--mark-today)"
            fontSize="12"
            fontWeight={600}
          >
            Today
          </text>
        </g>
      ) : null}
    </svg>
  );
}
