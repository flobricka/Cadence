import { useId } from "react";

import { formatDuration } from "../lib/format";
import { gapWords } from "../lib/ghost";
import type { RunSample } from "../lib/runStream";

interface GapStripProps {
  samples: RunSample[];
  gap: Array<number | null>;
  name: string;
  /** Everything after this sample is still a shadow. */
  index: number;
  width: number;
  pad: number;
}

const HEIGHT = 130;

/** The race against a ghost: above the line you lead, below it you chase. */
export function GapStrip({ samples, gap, name, index, width, pad }: GapStripProps) {
  const id = useId();
  const total = samples.at(-1)?.d || 1;
  const known = gap.filter((g): g is number => g != null);
  const high = Math.max(6, ...known) * 1.1;
  const low = Math.min(-6, ...known) * 1.1;
  const x = (d: number) => pad + (d / total) * (width - pad);
  const y = (v: number) => 6 + ((high - v) / (high - low)) * (HEIGHT - 12);
  let line = "";
  let lastX = pad;
  samples.forEach((s, i) => {
    const g = gap[i];
    if (g == null) return;
    lastX = x(s.d);
    line += `${line ? "L" : "M"}${lastX.toFixed(1)} ${y(g).toFixed(1)}`;
  });
  const area = `${line}L${lastX.toFixed(1)} ${y(0)}L${pad} ${y(0)}Z`;
  const step = [5, 10, 15, 30, 60, 120, 300, 600].find((s) => (high - low) / s <= 4) ?? 1200;
  const guides: number[] = [];
  for (let v = Math.ceil(low / step) * step; v <= high; v += step) guides.push(v);
  const cursor = x(samples[index]?.d ?? 0);
  const end = known.at(-1);

  const shapes = (
    <>
      <path d={area} fill="var(--mark-run)" clipPath={`url(#${id}-up)`} />
      <path d={area} fill="var(--mark-ride)" clipPath={`url(#${id}-down)`} />
    </>
  );

  return (
    <div className="strip">
      <div className="strip-head">
        <h3>Against {name}</h3>
        <span className="soft small num">{end != null ? `finished ${gapWords(end)}` : ""}</span>
      </div>
      <svg
        height={HEIGHT}
        viewBox={`0 0 ${width} ${HEIGHT}`}
        role="img"
        aria-label={`Seconds ahead or behind over distance. Finished ${gapWords(end)}.`}
      >
        <defs>
          <clipPath id={`${id}-up`}>
            <rect x={0} y={0} width={width} height={y(0)} />
          </clipPath>
          <clipPath id={`${id}-down`}>
            <rect x={0} y={y(0)} width={width} height={HEIGHT - y(0)} />
          </clipPath>
          <clipPath id={`${id}-run`}>
            <rect x={0} y={0} width={cursor} height={HEIGHT} />
          </clipPath>
        </defs>
        {guides.map((g) => (
          <g key={g}>
            <line className="grid-line" x1={pad} x2={width} y1={y(g)} y2={y(g)} />
            <text className="axis" x={pad - 8} y={y(g)} textAnchor="end" dominantBaseline="central">
              {g === 0 ? "level" : `${g > 0 ? "+" : "−"}${formatDuration(Math.abs(g))}`}
            </text>
          </g>
        ))}
        <g opacity={0.28}>{shapes}</g>
        <g clipPath={`url(#${id}-run)`}>{shapes}</g>
        <line x1={pad} x2={width} y1={y(0)} y2={y(0)} stroke="var(--ink)" strokeWidth={1.5} />
      </svg>
    </div>
  );
}
