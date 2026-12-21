interface BarChartProps {
  values: number[];
  labels?: string[];
  annotateIndex?: number;
  annotateLabel?: string;
  color?: string;
  height?: number;
  ariaLabel: string;
}

export function BarChart({
  values,
  labels,
  annotateIndex,
  annotateLabel,
  color = "var(--mark-run)",
  height = 160,
  ariaLabel,
}: BarChartProps) {
  const width = 640;
  const padX = 8;
  const padY = 12;
  const max = Math.max(1, ...values);
  const barGap = 1;
  const usable = width - padX * 2;
  const barWidth = values.length > 0 ? usable / values.length : usable;

  return (
    <svg
      className="chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={ariaLabel}
    >
      <line
        className="chart-grid"
        x1={padX}
        x2={width - padX}
        y1={height - padY}
        y2={height - padY}
      />
      {values.map((value, i) => {
        const h = ((value / max) * (height - padY * 2)) || 0;
        const x = padX + i * barWidth;
        const y = height - padY - h;
        const isAnno = annotateIndex === i;
        return (
          <g key={i}>
            <rect
              x={x + barGap / 2}
              y={y}
              width={Math.max(1, barWidth - barGap)}
              height={h}
              fill={color}
              opacity={isAnno ? 1 : 0.75}
            >
              {labels?.[i] ? <title>{`${labels[i]}: ${value.toFixed(1)}`}</title> : null}
            </rect>
            {isAnno && annotateLabel ? (
              <text
                x={x + barWidth / 2}
                y={Math.max(12, y - 4)}
                textAnchor="middle"
                className="chart-axis"
                fill="var(--text-secondary)"
                fontSize="10"
              >
                {annotateLabel}
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
