interface VolumeRampProps {
  weeks: Array<{ week: number; km: number }>;
  currentWeek: number;
  ariaLabel: string;
}

export function VolumeRamp({ weeks, currentWeek, ariaLabel }: VolumeRampProps) {
  const width = 720;
  const height = 180;
  const pad = 20;
  const max = Math.max(1, ...weeks.map((w) => w.km));
  const barW = weeks.length > 0 ? (width - pad * 2) / weeks.length : 1;

  const area = weeks
    .map((w, i) => {
      const x = pad + i * barW + barW / 2;
      const y = height - pad - (w.km / max) * (height - pad * 2);
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel}>
      {area ? (
        <path
          d={`${area} L ${pad + (weeks.length - 0.5) * barW} ${height - pad} L ${pad + barW / 2} ${height - pad} Z`}
          fill="color-mix(in srgb, #0b2823 55%, transparent)"
        />
      ) : null}
      {weeks.map((w, i) => {
        const h = (w.km / max) * (height - pad * 2);
        const x = pad + i * barW;
        const y = height - pad - h;
        const isNow = w.week === currentWeek;
        return (
          <g key={w.week}>
            <rect
              x={x + barW * 0.18}
              y={y}
              width={barW * 0.64}
              height={h}
              rx={8}
              fill={isNow ? "var(--mark-gold)" : "#0e7c66"}
            />
            <text
              x={x + barW / 2}
              y={height - 4}
              textAnchor="middle"
              fill="currentColor"
              fontSize="12"
              className="chart-axis"
            >
              {Math.round(w.km)} km
            </text>
            {isNow ? (
              <text
                x={x + barW / 2}
                y={Math.max(14, y - 8)}
                textAnchor="middle"
                fill="currentColor"
                fontSize="12"
                fontWeight={700}
              >
                Today
              </text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
