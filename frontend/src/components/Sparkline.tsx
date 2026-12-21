interface SparklineProps {
  values: number[];
  color?: string;
  height?: number;
  ariaLabel: string;
}

export function Sparkline({
  values,
  color = "var(--mark-run)",
  height = 36,
  ariaLabel,
}: SparklineProps) {
  const width = 120;
  const max = Math.max(0.001, ...values);
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const d = values
    .map((v, i) => {
      const x = i * step;
      const y = height - (v / max) * (height - 4) - 2;
      return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
    })
    .join(" ");

  return (
    <svg className="chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ariaLabel}>
      {values.map((v, i) => {
        const x = i * step;
        const h = (v / max) * (height - 4);
        return (
          <rect
            key={i}
            x={x - Math.max(1, step * 0.35) / 2}
            y={height - h - 2}
            width={Math.max(1, step * 0.35)}
            height={h}
            fill={color}
            opacity={0.85}
          />
        );
      })}
      {d ? <path d={d} fill="none" stroke={color} strokeWidth={1.25} opacity={0.35} /> : null}
    </svg>
  );
}
